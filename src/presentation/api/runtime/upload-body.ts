/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How an upload route reads its request body: slice by slice, as the bytes
 * arrive, telling the upload's deadline of each one (`upload-deadline.ts`).
 *
 * The read never throws. A body the deadline cut, or one the client stopped
 * sending in the middle, ends the read with an outcome the route answers like
 * any refusal, so no such request ever reaches the error boundary a second
 * time as an internal error.
 */

import { Effect } from 'effect'
import { uploadDeadlineOf } from '@/presentation/api/middleware/upload-deadline'
import { storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { answeredSignalOf } from '@/presentation/api/runtime/request-answered'
import type { Context } from 'hono'

/** How reading an upload's body ended. */
export type UploadBodyEnd<R> =
  /** Every byte arrived. */
  | { readonly kind: 'ended' }
  /** The route stopped reading, for the reason a slice gave (a cap passed). */
  | { readonly kind: 'stopped'; readonly reason: R }
  /** The upload's deadline cut it: its `504` is already answered. */
  | { readonly kind: 'cut' }
  /** The body broke off before its end: the client went, or the stream failed. */
  | { readonly kind: 'broken'; readonly cause: unknown }

/** What the route does with one slice: nothing to say, or the reason to stop reading. */
export type UploadSliceHandler<R> = (slice: Uint8Array) => R | undefined | Promise<R | undefined>

/** The end of a read that arrived nowhere near a slice: cut, broken, or the body's own end. */
type BodyEndWithoutSlice = Exclude<UploadBodyEnd<never>, { readonly kind: 'stopped' }>

/** The next slice of the body, or how it ended. */
const nextSlice = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  cut: AbortSignal | undefined,
  client: AbortSignal
): Promise<Uint8Array | BodyEndWithoutSlice> => {
  const { done, value } = await reader.read()
  if (cut?.aborted === true) return { kind: 'cut' }
  if (!done) return value
  // A client that went mid-body may read as an end: its own signal tells.
  if (client.aborted) return { kind: 'broken', cause: client.reason }
  return { kind: 'ended' }
}

/** Hand each slice to `onSlice` until the body ends or a slice answers a reason to stop. */
const pumpSlices = async <R>(
  next: () => Promise<Uint8Array | BodyEndWithoutSlice>,
  onSlice: UploadSliceHandler<R>
): Promise<UploadBodyEnd<R>> => {
  // One read per slice, as it arrives: a recursion would hold a promise per slice.
  while (true) {
    const slice = await next()
    if (!(slice instanceof Uint8Array)) return slice
    const reason = await onSlice(slice)
    if (reason !== undefined) return { kind: 'stopped', reason }
  }
}

/**
 * Read the request body to its end, handing each slice to `onSlice` as it
 * arrives. A slice answering a reason stops the read there; the rest of the
 * body is never read.
 */
export const readUploadBody = async <R>(
  c: Context,
  onSlice: UploadSliceHandler<R>
): Promise<UploadBodyEnd<R>> => {
  const deadline = uploadDeadlineOf(c)
  const { body, signal: client } = c.req.raw
  if (body === null) {
    deadline?.ended()
    return { kind: 'ended' }
  }
  const reader = body.getReader()
  const release = (): void => {
    reader.cancel().catch(() => undefined)
  }
  deadline?.signal.addEventListener('abort', release, { once: true })
  const end = await pumpSlices(async () => {
    const slice = await nextSlice(reader, deadline?.signal, client)
    if (slice instanceof Uint8Array) deadline?.arrived(slice.byteLength)
    return slice
  }, onSlice).catch((cause: unknown): UploadBodyEnd<R> =>
    deadline?.signal.aborted === true ? { kind: 'cut' } : { kind: 'broken', cause }
  )
  deadline?.signal.removeEventListener('abort', release)
  if (end.kind === 'ended') deadline?.ended()
  if (end.kind === 'stopped') release()
  return end
}

/**
 * The answer to a body that did not arrive in full. A cut one is never sent —
 * the deadline has answered `504` already — and a broken one names nothing of
 * what arrived.
 */
export const unfinishedBodyResponse = (
  c: Context,
  end: Extract<UploadBodyEnd<unknown>, { readonly kind: 'cut' | 'broken' }>
): Response =>
  end.kind === 'cut'
    ? c.json(storageErrorBody('Gateway Timeout', 'GATEWAY_TIMEOUT'), 504)
    : c.json(storageErrorBody('The upload did not arrive in full', 'BAD_REQUEST'), 400)

/**
 * The listener idle guard's cut signal, handed to the app as `idleCut` in its
 * `env` (`bun-listener.ts`): aborted once the guard answered `503` in the
 * route's place. Absent outside the listener (a request the app makes to
 * itself, a test).
 */
const idleCutOf = (c: Context): AbortSignal | undefined => {
  const env = c.env as { readonly idleCut?: unknown } | undefined
  return env?.idleCut instanceof AbortSignal ? env.idleCut : undefined
}

/**
 * Whether this upload was cut: by its own deadline (a stall or the ceiling,
 * answered `504`), or by the listener's idle guard (answered `503`). Either way
 * the caller has been told the upload failed.
 */
export const uploadWasCut = (c: Context): boolean =>
  uploadDeadlineOf(c)?.signal.aborted === true ||
  idleCutOf(c)?.aborted === true ||
  answeredSignalOf(c).aborted

/**
 * Run `store` unless the upload was cut: a caller answered with a cut never
 * finds the file stored afterwards. Checked immediately before the store call,
 * so it covers a cut that landed at any point before it, the checks after the
 * body included. A cut that lands while the store call is already running
 * cannot take the write back: that outcome is unknown to the caller, and the
 * manual says so. The answer to a cut upload is never sent; the cut's own is.
 */
export const storeUnlessCut = <A, E, R>(
  c: Context,
  store: Effect.Effect<A, E, R>
): Effect.Effect<A | Response, E, R> =>
  Effect.suspend((): Effect.Effect<A | Response, E, R> =>
    uploadWasCut(c) ? Effect.succeed(unfinishedBodyResponse(c, { kind: 'cut' })) : store
  )
