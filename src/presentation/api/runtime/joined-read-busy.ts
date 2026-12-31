/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Context } from 'hono'

/**
 * A reader waiting on another reader's computation of the same read
 * (`tables/shared-read.ts`) is answered busy when that computation is stopped
 * at its deadline, and by her own deadline too while she still waits on it
 * (`middleware/request-guards.ts`): the work was never hers, and asking again
 * a little later is the right thing to do. The two answers are this one.
 */

/** How long a reader answered busy for a shared read is asked to wait. */
export const JOINED_READ_RETRY_AFTER_SECONDS = 5

/** The requests waiting now on another reader's computation. */
const waitingOnAnother = new WeakSet<Request>()

/** What a request tells while it waits on another's computation: `true` from its start, `false` at its end. */
export const joiningOf =
  (c: Context) =>
  (waiting: boolean): void => {
    if (waiting) waitingOnAnother.add(c.req.raw)
    else waitingOnAnother.delete(c.req.raw)
  }

/** Whether the request `c` received is waiting now on another reader's computation. */
export const waitsOnAnotherRead = (c: Context): boolean => waitingOnAnother.has(c.req.raw)

/** The busy answer of a reader whose shared read could not be answered in time. */
export const joinedReadBusy = (c: Context): Response =>
  c.json(
    {
      success: false,
      error: 'busy',
      message: `This app is busy right now; try again in ${String(JOINED_READ_RETRY_AFTER_SECONDS)} seconds`,
      code: 'SERVICE_UNAVAILABLE',
    },
    503,
    { 'Retry-After': String(JOINED_READ_RETRY_AFTER_SECONDS), 'Cache-Control': 'no-store' }
  )
