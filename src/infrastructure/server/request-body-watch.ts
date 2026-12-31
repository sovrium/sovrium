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
 * is buffered here and the handler's reads keep their pace. What a request is
 * judged on before its handler runs may be read ahead ({@link readAheadOf}):
 * those parts are kept in one buffer, handed on first. A part is reported
 * as it passes; the end is reported once, whichever way it comes: every byte
 * read (`complete`), the handler cancelling its read (it has what it needs, or
 * refused the rest), or the body breaking off (the client went).
 *
 * A request with no body, and a WebSocket upgrade, are returned untouched: the
 * upgrade must reach `server.upgrade()` as the very request Bun handed over.
 */

import { RequestBodyReleasedError } from '@/domain/errors/request-body-released-error'
import {
  gatheredBytes,
  NO_BYTES,
  withPiece,
  type GrowingBytes,
} from '@/domain/kernel/identity/growing-bytes'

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

/** Reading a watched body before its handler does; every byte read is still the handler's. */
export interface ReadAhead {
  /** The body's next part, or `undefined` at its end. Fails when the body breaks off. */
  readonly next: () => Promise<Uint8Array | undefined>
}

const readsAhead = new WeakMap<Request, ReadAhead>()

/** How to read `request`'s body ahead of its handler; `undefined` for a request not watched here. */
export const readAheadOf = (request: Request): ReadAhead | undefined => readsAhead.get(request)

/** The original's parts, one at a time, telling `watcher` of each and of the end. */
const watchedParts = (reader: ReadableStreamDefaultReader<Uint8Array>, watcher: BodyWatcher) => {
  const state = { ended: false, released: false }
  const end = (how: BodyEnd): void => {
    if (state.ended) return
    state.ended = true
    watcher.ended(how)
  }
  return {
    next: async (): Promise<Uint8Array | undefined> => {
      const read = await reader.read().catch((cause: unknown) => {
        end('broken')
        throw cause
      })
      if (state.released) throw new RequestBodyReleasedError()
      if (read.done) {
        end('complete')
        return undefined
      }
      watcher.part(read.value.byteLength)
      return read.value
    },
    cancel: (reason: unknown): Promise<void> => {
      end('cancelled')
      return reader.cancel(reason)
    },
    release: (): void => {
      if (state.released) return
      state.released = true
      // A body already ended or cancelled has nothing left to let go.
      reader.cancel().catch(() => undefined)
    },
  }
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
  const parts = watchedParts(request.body.getReader(), watcher)
  const ahead: { kept: GrowingBytes; reading: Promise<unknown> | undefined } = {
    kept: NO_BYTES,
    reading: undefined,
  }
  const readAhead = async (): Promise<Uint8Array | undefined> => {
    const part = await parts.next()
    if (part !== undefined) ahead.kept = withPiece(ahead.kept, part)
    return part
  }
  const watched = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        // A part being read ahead is the handler's too: it comes first.
        await ahead.reading?.catch(() => undefined)
        const { kept } = ahead
        ahead.kept = NO_BYTES
        const part = kept.length > 0 ? gatheredBytes(kept) : await parts.next()
        if (part === undefined) controller.close()
        else controller.enqueue(part)
      },
      cancel: parts.cancel,
    },
    // Read the original only when the handler asks: no part waits here.
    { highWaterMark: 0 }
  )
  const rebuilt = new Request(request, { body: watched, duplex: 'half' } as RequestInit)
  readsAhead.set(rebuilt, {
    next: () => {
      const reading = readAhead()
      ahead.reading = reading
      return reading
    },
  })
  return { request: rebuilt, release: parts.release }
}
