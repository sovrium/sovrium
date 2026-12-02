/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An S3 write bounded by its progress, not by its length.
 *
 * A fixed deadline on a write fails some file on some link: a large file over
 * a slow uplink takes as long as it takes. What a write must not do is stop
 * moving. So the bytes reach the client through a stream that measures the
 * time since the store last took a slice; past {@link S3_WRITE_STALL_MS}
 * without one, the stream fails. A failing stream is how Bun's S3 client
 * aborts a write (its multipart upload is aborted, never completed), so a
 * stopped write leaves no object behind. A `fetch` body fails the same way,
 * and the request is cancelled.
 *
 * The whole write is still bounded by the upload's own ceiling,
 * `BUCKET_UPLOAD_TIMEOUT_MS`, applied by the caller.
 */

import type { UploadContent } from '@/application/ports/services/storage-service'

/**
 * How long a write may go without the store taking a byte before it is cut.
 * The client takes a part's bytes, then sends the part: one part over a slow
 * uplink legitimately takes a minute, so a write is cut only after twice that
 * without the client asking for more.
 */
export const S3_WRITE_STALL_MS = 120_000

/** The timer a watch runs on: the runtime's, or a test's. */
export interface StallTimers {
  readonly set: (fire: () => void, ms: number) => unknown
  readonly clear: (handle: unknown) => void
}

const RUNTIME_TIMERS: StallTimers = {
  set: (fire, ms) => setTimeout(fire, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The bytes of a write, watched: the stream to hand the client, and whether it stalled. */
export interface WatchedWrite {
  readonly body: ReadableStream<Uint8Array>
  /** Whether the stream failed because the store stopped taking bytes. */
  readonly stalled: () => boolean
  /**
   * Stop watching once the write ended. A stream the store had not read to its
   * end is failed, so a write given up on (its ceiling passed, or the store
   * refused it) is aborted rather than left to finish.
   */
  readonly stop: () => void
}

/** The failure a stalled stream ends with. */
export class S3WriteStalled extends Error {
  constructor(stallMs: number) {
    super(`the store took no byte of the write for ${String(stallMs)}ms`)
    this.name = 'S3WriteStalled'
  }
}

const sourceOf = (content: UploadContent): ReadableStream<Uint8Array> =>
  content instanceof Uint8Array ? new Blob([Uint8Array.from(content)]).stream() : content.stream()

/** The one mutable cell of a watch: its timer, how it ended, and the stream it fails. */
interface WatchState {
  timer: unknown
  stalled: boolean
  done: boolean
  controller: ReadableStreamDefaultController<Uint8Array> | undefined
}

/** The stall timer of one watch, and the two ways it ends: finished, or failed. */
const watchClock = (
  state: WatchState,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  bounds: { readonly stallMs: number; readonly timers: StallTimers }
) => {
  const disarm = (): void => {
    if (state.timer !== undefined) bounds.timers.clear(state.timer)
    state.timer = undefined
  }
  const finish = (): void => {
    state.done = true
    disarm()
  }
  const abort = (reason: Error): void => {
    if (state.done) return
    finish()
    state.controller?.error(reason)
    reader.cancel().catch(() => undefined)
  }
  const stall = (): void => {
    if (state.done) return
    state.stalled = true
    abort(new S3WriteStalled(bounds.stallMs))
  }
  const arm = (): void => {
    disarm()
    if (!state.done) state.timer = bounds.timers.set(stall, bounds.stallMs)
  }
  return { arm, finish, abort }
}

/**
 * Watch the store take the bytes of `content`: each slice it pulls re-arms the
 * stall timer, and the stream fails once `stallMs` passes without one. Once
 * the last slice is taken, the store completing the write is the caller's
 * ceiling to bound.
 */
export const watchWriteProgress = (
  content: UploadContent,
  stallMs: number = S3_WRITE_STALL_MS,
  timers: StallTimers = RUNTIME_TIMERS
): WatchedWrite => {
  const reader = sourceOf(content).getReader()
  const state: WatchState = { timer: undefined, stalled: false, done: false, controller: undefined }
  const clock = watchClock(state, reader, { stallMs, timers })
  const body = new ReadableStream<Uint8Array>(
    {
      start: (controller) => {
        state.controller = controller
        clock.arm()
      },
      // The store asks for the next slice: it is moving.
      pull: async (controller) => {
        clock.arm()
        const { done, value } = await reader.read()
        if (state.done) return
        if (done) {
          clock.finish()
          controller.close()
          return
        }
        controller.enqueue(value)
      },
      cancel: (reason) => {
        clock.finish()
        return reader.cancel(reason)
      },
    },
    { highWaterMark: 0 }
  )
  return {
    body,
    stalled: () => state.stalled,
    stop: () => clock.abort(new Error('the write was given up on before the store read all of it')),
  }
}
