/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The deadline an upload to a bucket runs under, in place of `API_TIMEOUT_MS`.
 *
 * Every other `/api/*` call must answer within `API_TIMEOUT_MS` (30 s by
 * default). A file on a slow link legitimately takes longer than that to
 * arrive, so the two routes a file is uploaded through — the multipart
 * `POST /api/buckets/:bucket/files` and the signed `PUT /api/buckets/:bucket/signed`
 * — are cut on two other grounds instead:
 *
 * - **a stall**: `API_TIMEOUT_MS` passes without 1 KiB per second of it of the
 *   body arriving (30 KiB in 30 s at the default). The slices the route reads
 *   re-arm the timer once they add up to that ({@link UploadDeadline.arrived}),
 *   so a client that keeps sending is never cut by it, and one trickling a
 *   byte at a time to hold the connection is;
 * - **a ceiling**: `BUCKET_UPLOAD_TIMEOUT_MS` (ten minutes by default) passes
 *   since the request began, however steadily the bytes arrive.
 *
 * Either cut answers `504`, through the error boundary like every other
 * timeout, so it is logged once, as the 504 it is. The route learns of the cut
 * through {@link UploadDeadline.signal} and stops reading; what it answers then
 * is never sent, and it must not throw, or the error boundary would log the
 * same request a second time as an internal error.
 *
 * A plain `hono/timeout` cannot express the stall: its one timer never hears
 * that bytes are still arriving.
 */

import { HTTPException } from 'hono/http-exception'
import { MAX_TIMER_MS } from '@/domain/models/process-env/ai/speech'
import { markAnswered } from '@/presentation/api/runtime/request-answered'
import type { Context, MiddlewareHandler } from 'hono'

/**
 * The slowest an upload may arrive and still count as arriving: 1 KiB per
 * second of the stall limit. Below it, the bytes are a held connection, not an
 * upload, and the stall limit cuts them as it cuts silence.
 */
const STALL_FLOOR_BYTES_PER_SECOND = 1024

/** The multipart upload route and the signed upload route, and nothing else on their prefixes. */
const UPLOAD_ROUTES: readonly (readonly [string, RegExp])[] = [
  ['POST', /^\/api\/buckets\/[^/]+\/files$/],
  ['PUT', /^\/api\/buckets\/[^/]+\/signed$/],
]

/** Whether a request is an upload to a bucket, the one kind of call {@link uploadDeadline} governs. */
export const isBucketUploadRoute = (method: string, path: string): boolean =>
  UPLOAD_ROUTES.some(([routeMethod, pattern]) => method === routeMethod && pattern.test(path))

/** What a route reading an upload's body tells its deadline, and how it learns of a cut. */
export interface UploadDeadline {
  /** Aborted when the upload is cut: the route stops reading and stores nothing. */
  readonly signal: AbortSignal
  /**
   * A slice of the body, `bytes` long, arrived: once the slices since the
   * last re-arm add up to the stall floor, the stall timer starts again.
   */
  readonly arrived: (bytes: number) => void
  /** The whole body arrived: no stall can follow, and only the ceiling still runs. */
  readonly ended: () => void
}

/** The timer functions a deadline runs on: the runtime's, or a test's. */
export interface DeadlineTimers {
  readonly set: (fire: () => void, ms: number) => unknown
  readonly clear: (handle: unknown) => void
}

const RUNTIME_TIMERS: DeadlineTimers = {
  set: (fire, ms) => setTimeout(fire, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * Start the two timers of one upload. `onCut` runs once, at the first of the
 * stall or the ceiling; `stop` clears both once the request has answered.
 */
export const startUploadDeadline = (input: {
  readonly stallMs: number
  readonly ceilingMs: number
  readonly onCut: () => void
  readonly timers?: DeadlineTimers
}): UploadDeadline & { readonly stop: () => void } => {
  const timers = input.timers ?? RUNTIME_TIMERS
  const cut = new AbortController()
  const fire = (): void => {
    if (cut.signal.aborted) return
    stopTimers()
    cut.abort()
    input.onCut()
  }
  const stallMs = Math.min(input.stallMs, MAX_TIMER_MS)
  const floorBytes = STALL_FLOOR_BYTES_PER_SECOND * Math.ceil(stallMs / 1000)
  // The one mutable cell of the deadline: the stall timer, replaced once the
  // slices since the last re-arm reach the floor, and the bytes counted so far.
  const state: { stall: unknown; credited: number } = {
    stall: timers.set(fire, stallMs),
    credited: 0,
  }
  const ceiling = timers.set(fire, Math.min(input.ceilingMs, MAX_TIMER_MS))
  const clearStall = (): void => {
    if (state.stall !== undefined) timers.clear(state.stall)
    state.stall = undefined
  }
  function stopTimers(): void {
    clearStall()
    timers.clear(ceiling)
  }
  return {
    signal: cut.signal,
    arrived: (bytes) => {
      if (cut.signal.aborted || state.stall === undefined) return
      state.credited += bytes
      if (state.credited < floorBytes) return
      state.credited = 0
      timers.clear(state.stall)
      state.stall = timers.set(fire, stallMs)
    },
    ended: clearStall,
    stop: stopTimers,
  }
}

/** The deadline each upload request runs under, keyed by the request itself. */
const deadlines = new WeakMap<Request, UploadDeadline>()

/** The deadline of this upload request, or `undefined` outside the two upload routes. */
export const uploadDeadlineOf = (c: Context): UploadDeadline | undefined => deadlines.get(c.req.raw)

/**
 * The middleware that runs an upload route under its deadline: `stallMs` of
 * silence, or `ceilingMs` in all, answers `504` with a fresh exception per
 * request, as `gatewayTimeout` does for every other route.
 */
export const uploadDeadline =
  (stallMs: number, ceilingMs: number): MiddlewareHandler =>
  async (c, next) => {
    const cut = Promise.withResolvers<never>()
    const deadline = startUploadDeadline({
      stallMs,
      ceilingMs,
      onCut: () => {
        // The request's one answered signal: its writes still to commit roll back.
        markAnswered(c, 504)
        cut.reject(new HTTPException(504, { message: 'Gateway Timeout' }))
      },
    })
    deadlines.set(c.req.raw, deadline)
    try {
      await Promise.race([next(), cut.promise])
    } finally {
      deadline.stop()
    }
  }
