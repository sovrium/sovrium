/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hono middleware writing the `Server-Timing` header of a page answer.
 *
 * It opens the per-request timing box (`telemetry/server-timing-tracer.ts`)
 * around everything downstream, so `total` runs from the request's arrival to
 * the moment the answer is built. Writing the header is decided AFTER the
 * answer, from the mark the page funnels leave on the request
 * (`application/ports/contracts/page-timing-caller.ts`):
 *
 *  - only a page answer is marked (a full page, its content-only partial, a
 *    mounted console page), and only for a signed-in caller, after the page
 *    cache was decided — so a cached anonymous page never carries timings, and
 *    the data API and the health route never carry the header;
 *  - `SOVRIUM_SERVER_TIMING` (read once at start) chooses who sees what:
 *    `phases` gives the phases to members and the detail to administrators,
 *    `detail` gives the detail to everyone signed in, `off` writes nothing.
 *
 * A thrown downstream error propagates before the header is written, like the
 * query-count header beside it.
 */

import { pageTimingCallerOf } from '@/application/ports/contracts/page-timing-caller'
import { isApiPath } from '@/infrastructure/server/api-error-envelope'
import {
  serverTimingHeaderOf,
  withServerTimingBox,
} from '@/infrastructure/telemetry/server-timing-tracer'
import type { ServerTimingMode } from '@/domain/models/process-env/telemetry/server-timing'
import type { MiddlewareHandler } from 'hono'

const HEADER_NAME = 'Server-Timing'

/** A pass-through: `off` neither times nor writes anything. */
const passThrough: MiddlewareHandler = (_c, next) => next()

/**
 * Build the page timing middleware for the setting the server started with.
 */
export const serverTimingMiddleware = (mode: ServerTimingMode): MiddlewareHandler => {
  if (mode === 'off') return passThrough
  return async (c, next) => {
    const { snapshot } = await withServerTimingBox(async () => {
      await next()
    })
    const caller = pageTimingCallerOf(c)
    if (caller === undefined || isApiPath(c.req.path)) return
    const withDetail = mode === 'detail' || caller === 'administrator'
    c.res.headers.set(HEADER_NAME, serverTimingHeaderOf(snapshot(), withDetail))
  }
}
