/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { constants as zlibConstants, createGzip } from 'node:zlib'

/**
 * The server compresses its own answers.
 *
 * Applied at the listener (`buildBunServeOptions`), around the whole app, so it
 * reaches every answer that leaves over the socket — pages, the data API,
 * `/assets/*` — and none of the requests the app makes to itself in process
 * (`app.request()`, the self-dispatch handler, a static build), whose callers
 * read the body as text and would otherwise be handed gzip.
 *
 * The contract:
 *
 * - gzip only, and only to a client whose `Accept-Encoding` takes it (brotli is
 *   left to a proxy in front, which may re-encode as it likes);
 * - text answers only: HTML, JSON, JavaScript, CSS and SVG. Everything else is
 *   either already compressed (fonts, images, archives, PDF, octet streams) or
 *   an event stream, whose events must reach the page as they are written;
 * - only above {@link COMPRESSION_THRESHOLD_BYTES}: a body announcing a smaller
 *   `Content-Length` is sent unencoded, and a body of unknown length is read up to
 *   the threshold before deciding — never further, so a streamed page keeps
 *   streaming;
 * - an answer sent in parts (it says so: `X-Accel-Buffering: no`) is encoded
 *   whatever its size, which is not known when its first part leaves, and each
 *   part is flushed through the encoder as it is written, so compression never
 *   holds a part back ({@link flushedGzip});
 * - never a `HEAD`, a `204`, a `206` or a `304`, never an answer already
 *   carrying a `Content-Encoding`, never one marked `Cache-Control: no-transform`;
 * - a compressible answer varies on `Accept-Encoding` whether or not it was
 *   compressed for this client, and whatever its size (appended to any `Vary`
 *   already there), so a shared cache keeps the two variants apart;
 * - a `304` names the same `Vary` as the answer it confirms (RFC 9110 §15.4.5),
 *   since a cache refreshes its stored copy's headers from it (RFC 9111
 *   §4.3.4): a route answering `304` carries the confirmed answer's
 *   `Content-Type` on it ({@link confirmingAnswer}), this step appends
 *   `Accept-Encoding` when that type is one it compresses, and drops the
 *   `Content-Type`, which a `304` has no body to describe. A `304` naming no
 *   type (a transformed image) gains nothing, as its `200` did not;
 * - an `ETag` is kept as the route set it: it was taken over the content, not
 *   the octets on the wire, and the `304` the same route answers to an
 *   `If-None-Match` naming it carries the same tag, so a compressed page still
 *   revalidates. Weakening it here would make the `200` and the `304` disagree;
 * - only for a request the app itself, the reader or a top-level navigation
 *   started ({@link isCompressibleOrigin}): an answer to another origin's
 *   background request, script, stylesheet or frame is sent as it is, so a
 *   reader's data is never compressed for a request another site started. No
 *   `Vary` names the `Sec-Fetch-*` headers: only a `public` answer reaches a
 *   shared cache, and it holds no reader's data.
 *
 * There is no switch: a proxy that compresses too leaves an encoded answer
 * alone, and one that strips `Accept-Encoding` before forwarding is answered
 * plain and compresses itself.
 */

/** Below this many bytes an answer is sent as it is: gzip's framing would eat the gain. */
export const COMPRESSION_THRESHOLD_BYTES = 1024

/** The media types the server compresses: HTML, JSON (any `+json`), JavaScript, CSS, SVG. */
const COMPRESSIBLE_MEDIA_TYPE =
  /^(?:text\/(?:html|css|javascript)|application\/(?:json|javascript|x-javascript|[\w.-]+\+json)|image\/svg\+xml)$/i

/** Statuses whose answer has no body to encode, or a body a range refers to. */
const UNENCODABLE_STATUSES: ReadonlySet<number> = new Set([101, 204, 206, 304])

/** Whether a `Content-Type` header names a media type this server compresses. */
export const isCompressibleType = (contentType: string | null): boolean => {
  const mediaType = (contentType ?? '').split(';')[0]?.trim() ?? ''
  return COMPRESSIBLE_MEDIA_TYPE.test(mediaType)
}

/** The quality a coding's `Accept-Encoding` member gives it, or `undefined` when unnamed. */
const qualityOf = (members: readonly string[], coding: string): number | undefined => {
  const member = members.find((entry) => entry.split(';')[0]?.trim().toLowerCase() === coding)
  if (member === undefined) return undefined
  const q = /;\s*q\s*=\s*([0-9.]+)/i.exec(member)?.[1]
  return q === undefined ? 1 : Number(q)
}

/**
 * Whether an `Accept-Encoding` header takes gzip: named with a quality above
 * zero, or covered by a `*` above zero that gzip does not refuse by name. A
 * missing header takes no encoding.
 */
export const acceptsGzip = (header: string | null): boolean => {
  if (header === null) return false
  const members = header.split(',').map((member) => member.trim())
  const named = qualityOf(members, 'gzip') ?? qualityOf(members, 'x-gzip')
  if (named !== undefined) return named > 0
  return (qualityOf(members, '*') ?? 0) > 0
}

/** A `Vary` value with `Accept-Encoding` appended, unless it already names it or is `*`. */
export const varyWithAcceptEncoding = (vary: string | null): string => {
  if (vary === null || vary.trim() === '') return 'Accept-Encoding'
  const tokens = new Set(vary.split(',').map((token) => token.trim().toLowerCase()))
  return tokens.has('*') || tokens.has('accept-encoding') ? vary : `${vary}, Accept-Encoding`
}

/**
 * Whether the request was started by the app itself (`Sec-Fetch-Site:
 * same-origin`), by the reader (`none`) or by a top-level navigation
 * (`Sec-Fetch-Mode: navigate` with `Sec-Fetch-Dest: document`). A request
 * carrying no `Sec-Fetch-Site` (an old browser, `curl`, a proxy) counts as
 * one; any other `cross-site` or `same-site` request does not, whether or not
 * it carries a credential.
 */
export const isCompressibleOrigin = (request: Readonly<Request>): boolean => {
  const site = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase()
  if (site === undefined || site === 'same-origin' || site === 'none') return true
  const mode = request.headers.get('Sec-Fetch-Mode')?.trim().toLowerCase()
  const dest = request.headers.get('Sec-Fetch-Dest')?.trim().toLowerCase()
  return mode === 'navigate' && dest === 'document'
}

/**
 * Whether an answer of this kind, to `request`, is one the server compresses,
 * judged on its headers alone: not a `HEAD`, not already encoded, not a range,
 * not marked `no-transform`, and of a compressible type. Such an answer varies
 * on `Accept-Encoding`, and so does the `304` that confirms it.
 */
const isEncodableKind = (request: Readonly<Request>, headers: Headers): boolean => {
  if (request.method === 'HEAD') return false
  if (headers.has('Content-Encoding') || headers.has('Content-Range')) return false
  if (/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(headers.get('Cache-Control') ?? '')) return false
  return isCompressibleType(headers.get('Content-Type'))
}

/**
 * Whether an answer to `request` may be compressed at all — its method, status,
 * headers and type allow it. The client's `Accept-Encoding` is not consulted,
 * nor the body's size: an answer this accepts varies on it either way.
 */
export const isEncodableAnswer = (request: Readonly<Request>, response: Response): boolean =>
  response.body !== null &&
  !UNENCODABLE_STATUSES.has(response.status) &&
  isEncodableKind(request, response.headers)

/** Whether a body announcing its length announces one below the threshold. */
const announcesSmallBody = (headers: Headers): boolean => {
  const length = headers.get('Content-Length')
  return length !== null && Number(length) < COMPRESSION_THRESHOLD_BYTES
}

/** The first chunks of a body, read until they reach the threshold or the body ends. */
interface BodyPrefix {
  readonly chunks: readonly Uint8Array<ArrayBuffer>[]
  readonly size: number
  readonly ended: boolean
}

const readPrefix = async (
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  prefix: BodyPrefix = { chunks: [], size: 0, ended: false }
): Promise<BodyPrefix> => {
  if (prefix.size >= COMPRESSION_THRESHOLD_BYTES) return prefix
  const { done, value } = await reader.read()
  if (done) return { ...prefix, ended: true }
  return readPrefix(reader, {
    chunks: [...prefix.chunks, value],
    size: prefix.size + value.byteLength,
    ended: false,
  })
}

/** The body again: the chunks already read, then whatever the reader still holds. */
const replayedBody = (
  chunks: readonly Uint8Array<ArrayBuffer>[],
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>
): ReadableStream<BufferSource> => {
  const replay = { position: 0 }
  return new ReadableStream<BufferSource>({
    async pull(controller) {
      const next = chunks[replay.position]
      if (next !== undefined) {
        replay.position += 1
        return controller.enqueue(next)
      }
      const { done, value } = await reader.read()
      if (done) return controller.close()
      controller.enqueue(value)
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

/** Whether an answer says it is sent in parts, each to reach the reader as it is written. */
const isSentInParts = (headers: Headers): boolean =>
  headers.get('X-Accel-Buffering')?.trim().toLowerCase() === 'no'

/**
 * `body` gzip-encoded, each of its chunks flushed through the encoder before
 * the next is read: what a chunk holds leaves as soon as it is written, at the
 * cost of a few bytes per chunk. `CompressionStream` keeps its input until it
 * has enough to fill a block, which would hold a page's first part back until
 * its last.
 */
export const flushedGzip = (
  body: ReadableStream<Uint8Array<ArrayBuffer>>
): ReadableStream<Uint8Array<ArrayBuffer>> => {
  const gzip = createGzip()
  const reader = body.getReader()
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      gzip.on('data', (chunk: Uint8Array) => controller.enqueue(new Uint8Array(chunk)))
      gzip.on('end', () => controller.close())
      gzip.on('error', (error) => controller.error(error))
    },
    async pull(controller) {
      const next = await reader.read().catch((error: unknown) => {
        // A body that failed while being read fails for the client too.
        controller.error(error)
        return undefined
      })
      if (next === undefined) {
        gzip.destroy()
      } else if (next.done) {
        gzip.end()
      } else {
        // Resolved once the chunk's encoded bytes have been emitted.
        await new Promise<void>((resolve) => {
          gzip.write(next.value)
          gzip.flush(zlibConstants.Z_SYNC_FLUSH, () => resolve())
        })
      }
    },
    cancel(reason) {
      gzip.destroy()
      return reader.cancel(reason)
    },
  })
}

/** The answer's headers with `Accept-Encoding` added to its `Vary`. */
const varyingHeaders = (response: Response): Headers => {
  const headers = new Headers(response.headers)
  headers.set('Vary', varyWithAcceptEncoding(headers.get('Vary')))
  return headers
}

const answerWith = (response: Response, body: BodyInit | null, headers: Headers): Response =>
  new Response(body, { status: response.status, statusText: response.statusText, headers })

/** The answer with `body`, already gzip-encoded, and the headers saying so. */
const encoded = (response: Response, body: BodyInit, headers: Headers): Response => {
  headers.set('Content-Encoding', 'gzip')
  headers.delete('Content-Length')
  return answerWith(response, body, headers)
}

/**
 * A `304` as it leaves the server: naming `Accept-Encoding` in its `Vary` when
 * the answer it confirms is one this step compresses, so a cache refreshing
 * its stored copy from it keeps the encoded and the plain copies apart. The
 * route carries that answer's `Content-Type` on the `304` for this step to
 * read; it is dropped here, a `304` having no body to describe.
 */
const confirmingAnswer = (request: Readonly<Request>, response: Response): Response => {
  if (!response.headers.has('Content-Type')) return response
  const headers = isEncodableKind(request, response.headers)
    ? varyingHeaders(response)
    : new Headers(response.headers)
  headers.delete('Content-Type')
  return answerWith(response, null, headers)
}

/**
 * The answer to send for `request`: `response` gzip-encoded when the client
 * takes gzip, the request came from an origin that may be answered compressed,
 * and the answer qualifies, otherwise the same bytes, marked as
 * varying on `Accept-Encoding` when they could have been encoded. A `304`
 * names the same `Vary` as the answer it confirms.
 */
export const compressAnswer = async (
  request: Readonly<Request>,
  response: Response
): Promise<Response> => {
  if (response.status === 304) return confirmingAnswer(request, response)
  if (!isEncodableAnswer(request, response) || response.body === null) return response
  const headers = varyingHeaders(response)
  const takesGzip =
    acceptsGzip(request.headers.get('Accept-Encoding')) && isCompressibleOrigin(request)
  if (!takesGzip) return answerWith(response, response.body, headers)
  if (isSentInParts(response.headers)) return encoded(response, flushedGzip(response.body), headers)
  if (announcesSmallBody(response.headers)) return answerWith(response, response.body, headers)
  return encodedPastThreshold(response, response.body, headers)
}

/** `body` gzip-encoded once it is known to reach the threshold, else as it is. */
const encodedPastThreshold = async (
  response: Response,
  whole: ReadableStream<Uint8Array<ArrayBuffer>>,
  headers: Headers
): Promise<Response> => {
  const reader = whole.getReader()
  const prefix = await readPrefix(reader).catch(() => undefined)
  // A body that failed while being read is replayed as it is, so it fails for the client too.
  if (prefix === undefined) return answerWith(response, replayedBody([], reader), headers)
  const body = replayedBody(prefix.chunks, reader)
  if (prefix.ended && prefix.size < COMPRESSION_THRESHOLD_BYTES) {
    return answerWith(response, body, headers)
  }
  return encoded(response, body.pipeThrough(new CompressionStream('gzip')), headers)
}
