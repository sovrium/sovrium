/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect, Stream } from 'effect'
import { holdAdmissionTurn } from '@/application/ports/contracts/admission-turn'
import { logError } from '@/infrastructure/logging/logger'
import { armSocketIdleTimeout } from './effect-sse'
import type { Context } from 'hono'

/**
 * How long the request keeps its admission turn at the most, counted from its
 * first byte. The turn is given back when the download ends; a reader on a slow
 * line leaves the server idle between two reads, so she never pins it longer.
 */
const LONGEST_TURN_MS = 60_000

/** How long the download may say nothing: one large file read from a distant store. */
const LONGEST_SILENCE_MS = 180_000

/** Keep the turn until the function returned is called, or until the longest it may be held. */
const holdTurn = (c: Context): (() => void) => {
  const release = holdAdmissionTurn(c)
  const timer = setTimeout(release, LONGEST_TURN_MS)
  timer.unref()
  return () => {
    clearTimeout(timer)
    release()
  }
}

/**
 * Answer with a file written while it is read: `bytes` run on the services of
 * the request, one chunk ahead of the reader, and stop when she leaves. A
 * failure once the first byte is out cuts the download short, so an incomplete
 * file is never taken for a whole one; its cause is logged.
 */
export const streamedDownload = <E, R>(
  c: Context,
  bytes: Stream.Stream<Uint8Array, E, R>,
  headers: Readonly<Record<string, string>>
): Effect.Effect<Response, never, R> =>
  Effect.gen(function* () {
    // A HEAD request asks what the download is, not for it: nothing is read.
    if (c.req.method === 'HEAD') return c.body(null, 200, headers)
    const services = yield* Effect.context<R>()
    const release = holdTurn(c)
    armSocketIdleTimeout(c, LONGEST_SILENCE_MS)
    const watched = bytes.pipe(
      Stream.tapCause((cause) =>
        Effect.sync(() => {
          if (!Cause.hasInterruptsOnly(cause)) logError('[download] cut short', cause)
        })
      ),
      Stream.ensuring(Effect.sync(release))
    )
    const body = Stream.toReadableStreamWith(watched, services, { signal: c.req.raw.signal })
    return c.body(body as ReadableStream<Uint8Array<ArrayBuffer>>, 200, headers)
  })
