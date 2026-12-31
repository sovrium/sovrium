/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Duration } from 'effect'
import { holdAdmissionTurn } from '@/application/ports/contracts/admission-turn'
import {
  SECTION_DRAW_DEADLINE,
  SECTION_DRAW_MARGIN,
} from '@/application/use-cases/pages/draw-page-parts-with-plan'
import { servedRequest } from '@/infrastructure/logging/request-effect'
import type { PageReadWidth } from '@/presentation/api/runtime/page-read-width'
import type { Context } from 'hono'

/**
 * The stream of a page sent in parts (`page-parts-answer.ts`), and what ends
 * with it.
 *
 * A page's answer leaves its route at the first part, while its late sections
 * still read. What the request holds is held until the stream is over (its
 * last part written, or its reader gone), never only until the first byte:
 *
 * - **its admission turn** (`holdAdmissionTurn`): the next request in line is
 *   let in when this one stops working, not when it starts answering. A hold
 *   that is never given back cannot pin the turn: it is released anyway once
 *   every late section is past its own time ({@link turnBackstopMs}).
 * - **its read width**: a read still waiting for its place, or asked later,
 *   starts nothing once the answer is over.
 * - **its reads**: a reader who closes the stream has left, and the reads the
 *   page still runs stop as they would have had she left before the first
 *   part (unless the request already wrote).
 */

/** How long past a late section's own deadline a held turn is released anyway. */
const TURN_BACKSTOP_MARGIN_MS = 5000

/** When a hold of the admission turn is given back at the latest, counted from the first part. */
export const TURN_BACKSTOP_MS = Duration.toMillis(SECTION_DRAW_DEADLINE) + TURN_BACKSTOP_MARGIN_MS

/**
 * The backstop of a page whose wait for its reads ends at `waitDue`
 * (`Date.now()` time), counted from `now`: past its late sections' own time
 * (that wait plus their margin) by the same margin, and never sooner than
 * {@link TURN_BACKSTOP_MS}, so a guard the operator widened keeps the turn held
 * as long as the page's sections may still come.
 */
export const turnBackstopMs = (waitDue: number | undefined, now: number): number =>
  waitDue === undefined
    ? TURN_BACKSTOP_MS
    : Math.max(
        TURN_BACKSTOP_MS,
        waitDue - now + Duration.toMillis(SECTION_DRAW_MARGIN) + TURN_BACKSTOP_MARGIN_MS
      )

/** What ends with a page sent in parts: {@link partsEnd}. */
export interface PartsEnd {
  /** The first part is out: the answer now streams, and its end is the stream's. */
  readonly streaming: () => void
  /** Whether the answer streams: its end is then the stream's, not its route's. */
  readonly streams: () => boolean
  /** The answer is over: the width ends, the turn is given back. Once; later calls do nothing. */
  readonly end: () => void
  /** The reader closed the stream: the page's reads stop, then the answer is over. */
  readonly left: () => void
}

/**
 * What ends with the page in parts `c` asks for: its turn, taken now, and
 * `width`. Made where the request is served, so its reads are the request's.
 */
export const partsEnd = (
  c: Context,
  width: PageReadWidth | undefined,
  schedule: (fire: () => void, ms: number) => () => void = (fire, ms) => {
    // A backstop never keeps the process alive on its own: the stream it guards does that.
    const timer = setTimeout(fire, ms)
    timer.unref()
    return () => clearTimeout(timer)
  }
): PartsEnd => {
  const hold = holdAdmissionTurn(c)
  const served = servedRequest()
  const state = {
    streams: false,
    ended: false,
    released: false,
    cancelBackstop: (): void => undefined,
  }
  // Given back once, by the end or by the backstop, whichever comes first.
  const release = (): void => {
    if (state.released) return
    state.released = true
    hold()
  }
  const end = (): void => {
    if (state.ended) return
    state.ended = true
    state.cancelBackstop()
    width?.end()
    release()
  }
  return {
    streaming: () => {
      if (state.streams || state.ended) return
      state.streams = true
      // A leaked hold gives the turn back anyway: the timer is the only one, cleared at the end.
      state.cancelBackstop = schedule(release, turnBackstopMs(served?.waitDue, Date.now()))
    },
    streams: () => state.streams,
    end,
    left: () => {
      served?.left()
      end()
    },
  }
}

/**
 * The body of an answer sent in parts: what the route writes, and when the
 * reader left. `ends` is told once the answer is over, either way: by its last
 * part (`end`), or by its reader closing the stream (`left`).
 */
export const partsBody = (ends: Pick<PartsEnd, 'end' | 'left'>) => {
  const encoder = new TextEncoder()
  const gone = Promise.withResolvers<void>()
  const state: { controller?: ReadableStreamDefaultController<Uint8Array>; closed: boolean } = {
    closed: false,
  }
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      state.controller = controller
    },
    cancel: () => {
      state.closed = true
      ends.left()
      gone.resolve()
    },
  })
  const write = (html: string, last: boolean): void => {
    if (state.closed) return
    state.controller?.enqueue(encoder.encode(html))
    if (!last) return
    state.closed = true
    ends.end()
    state.controller?.close()
  }
  // Over once its last part is written or its reader is gone.
  return { stream, write, gone: gone.promise, ended: (): boolean => state.closed }
}
