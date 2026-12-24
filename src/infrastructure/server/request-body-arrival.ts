/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request takes its turn once its body has arrived
 * (`middleware/request-admission.ts`): a body still arriving holds no turn,
 * so a slow sender never keeps a reader's page load waiting.
 *
 * The body is awaited on a copy of the request's stream: the request itself
 * keeps its body whole, for whatever reads it downstream (a route's parsed
 * JSON, a form, a raw stream). Awaiting adds no bound and removes none: the
 * listener's guard still holds the body to its deadline and its silence rule
 * (`request-idle-guard.ts`), the listener to its size, and the route to its
 * own limit.
 *
 * Only a body within the limit of a route that takes no file
 * (`API_BODY_LIMIT_BYTES`) is awaited: anything larger can only be a file,
 * which the upload routes write to storage as it arrives, and holding it in
 * memory to admit it would cost what streaming saves. A body that declares a
 * larger length takes its turn on arrival. A body of unknown length (sent in
 * chunks) is read up to the limit: one that ends within it is awaited as if
 * it had declared its length; one that goes past it stops being read there and
 * takes its turn at once, its route refusing it or storing it as before. A
 * route that writes its body to storage as it arrives (a bucket upload, which
 * bounds its own body phase, or a form post carrying files, spooled and
 * refused as they arrive) takes its turn on arrival when the body's length is
 * unknown: its work is done while the body arrives, and a refusal is answered
 * before the rest is sent.
 *
 * Memory: the copy is a tee of the request's stream, so what it has read stays
 * buffered for the request until a route reads it: at most the limit, plus
 * the one chunk that crossed it, per arriving body. How many bodies arrive at
 * once is bounded by the listener's connections, each cut by the idle guard
 * when it falls silent or outlives its deadline.
 */

/** What awaiting a body came to: arrived (or not awaited), or its sender gone first. */
export type BodyArrival = 'arrived' | 'gone'

/**
 * Whether `request`'s body is awaited before its turn: a declared length
 * within `limitBytes`, or no declared length at all (read up to the limit)
 * unless its route `streams` it to storage as it arrives.
 */
const awaitsBody = (request: Request, limitBytes: number, streams: boolean): boolean => {
  if (request.body === null || request.method === 'GET' || request.method === 'HEAD') return false
  const length = request.headers.get('content-length')
  if (length === null) return !streams
  const declared = Number(length)
  return Number.isInteger(declared) && declared > 0 && declared <= limitBytes
}

/**
 * Read `reader` to its end, keeping nothing, or until more than `limitBytes`
 * have arrived, when it stops reading. A loop, not a recursion: a body sent in
 * many tiny chunks must not build one pending frame per chunk.
 */
const drain = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limitBytes: number
): Promise<'ended' | 'past-the-limit'> => {
  const read = { bytes: 0 }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return 'ended'
    read.bytes += value.byteLength
    if (read.bytes > limitBytes) return 'past-the-limit'
  }
}

/**
 * Wait until `request`'s body has arrived in full, when it is awaited (see the
 * module note), or until `gone` aborts. A body that fails to arrive is the
 * route's to answer, as it always was: it counts as arrived here.
 */
export const bodyArrival = async (
  request: Request,
  limitBytes: number,
  gone: AbortSignal,
  streams = false
): Promise<BodyArrival> => {
  if (!awaitsBody(request, limitBytes, streams)) return 'arrived'
  if (gone.aborted) return 'gone'
  const copy = (() => {
    try {
      return request.clone().body?.getReader()
    } catch {
      // A body already read (a screen ahead of the line) is whole: nothing to wait for.
      return undefined
    }
  })()
  if (copy === undefined) return 'arrived'
  const listening: { stop: () => void } = { stop: () => undefined }
  const left = new Promise<BodyArrival>((resolve) => {
    const onGone = (): void => resolve('gone')
    gone.addEventListener('abort', onGone, { once: true })
    listening.stop = () => gone.removeEventListener('abort', onGone)
  })
  const arrived = drain(copy, limitBytes).then(
    (end) => end,
    (): 'ended' => 'ended'
  )
  const outcome = await Promise.race([arrived, left])
  listening.stop()
  // Gone, or past the limit: the copy is read no further, and buffers nothing more.
  if (outcome !== 'ended') void copy.cancel().catch(() => undefined)
  return outcome === 'gone' ? 'gone' : 'arrived'
}
