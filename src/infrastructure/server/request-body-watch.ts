/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request whose body tells the listener's idle guard (`request-idle-guard.ts`)
 * when its bytes move: each part the handler reads, and the body's end.
 *
 * The body is handed on through a pass-through stream that reads the original
 * one part at a time, only when the handler asks for the next part, so nothing
 * is buffered here and the handler's reads keep their pace. A part is reported
 * as it passes; the end is reported once, whichever way it comes: every byte
 * read (`complete`), the handler cancelling its read (it has what it needs, or
 * refused the rest), or the body breaking off (the client went).
 *
 * A request with no body, and a WebSocket upgrade, are returned untouched: the
 * upgrade must reach `server.upgrade()` as the very request Bun handed over.
 */

import { RequestBodyReleasedError } from '@/domain/errors/request-body-released-error'

/** How a watched body ended. */
export type BodyEnd = 'complete' | 'cancelled' | 'broken'

/** What a watched body reports. */
export interface BodyWatcher {
  /** A part of the body, `bytes` long, passed to the handler. */
  readonly part: (bytes: number) => void
  /** The body ended; reported once. */
  readonly ended: (how: BodyEnd) => void
}

/** Whether a request carries a body the guard should watch. */
export const hasWatchableBody = (request: Request): boolean =>
  request.body !== null && request.headers.get('upgrade') === null

/** A watched request, and how to let its body go. */
export interface WatchedRequest {
  readonly request: Request
  /**
   * Stop reading the body: the rest is never read, and a handler still
   * reading it sees it fail rather than end, so a body cut short is never taken
   * for a whole one. Safe to call more than once.
   */
  readonly release: () => void
}

/**
 * `request` with its body passed through `watcher`, or `request` itself when it
 * has no body to watch. Everything else of the request, its signal included,
 * follows the original.
 */
export const watchRequestBody = (request: Request, watcher: BodyWatcher): WatchedRequest => {
  if (!hasWatchableBody(request) || request.body === null) {
    return { request, release: () => undefined }
  }
  const reader = request.body.getReader()
  const state = { ended: false, released: false }
  const end = (how: BodyEnd): void => {
    if (state.ended) return
    state.ended = true
    watcher.ended(how)
  }
  const watched = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        const read = await reader.read().catch((cause: unknown) => {
          end('broken')
          throw cause
        })
        if (state.released) {
          controller.error(new RequestBodyReleasedError())
          return
        }
        if (read.done) {
          end('complete')
          controller.close()
          return
        }
        watcher.part(read.value.byteLength)
        controller.enqueue(read.value)
      },
      cancel: (reason) => {
        end('cancelled')
        return reader.cancel(reason)
      },
    },
    // Read the original only when the handler asks: no part waits here.
    { highWaterMark: 0 }
  )
  return {
    request: new Request(request, { body: watched, duplex: 'half' } as RequestInit),
    release: () => {
      if (state.released) return
      state.released = true
      // A body already ended or cancelled has nothing left to let go.
      reader.cancel().catch(() => undefined)
    },
  }
}
