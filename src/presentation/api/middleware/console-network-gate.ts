/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's network (`SOVRIUM_CONSOLE_ALLOWED_NETWORKS`): every request to
 * the operator console from an address outside the listed networks is
 * answered 404, its sign-in page included, signed in or not.
 *
 * Mounted by the composition root ahead of the account gate and of every
 * route, so no session is read for such a request. The console's own API
 * families (`/api/admin/*`, `/api/auth/admin/*`) are console requests too
 * (`request-surface.ts`). The client address is the one every limit reads:
 * `TRUSTED_PROXY_HOPS` decides whether `X-Forwarded-For` is believed.
 */

import { rangeContains, type NetworkRange } from '@/domain/kernel/url/network-range'
import { getRequestClientIp } from './client-ip'
import { isConsolePath } from './request-surface'
import type { Context, MiddlewareHandler } from 'hono'

/** Everything the gate reads, supplied by the composition root. */
export interface ConsoleNetworkGateInputs {
  /** The networks the console answers; `undefined` when it is not limited. */
  readonly ranges: readonly NetworkRange[] | undefined
  /** The paths the operator console is mounted at (`/_admin`). */
  readonly consoleBasePaths: readonly string[]
  /** The platform's not-found answer of the request's family (JSON or page). */
  readonly notFound: (c: Context) => Response | Promise<Response>
}

/** The gate, or `undefined` when the console is not limited (then nothing is mounted). */
export const consoleNetworkGateFor = (
  inputs: ConsoleNetworkGateInputs
): MiddlewareHandler | undefined => {
  const { ranges, consoleBasePaths, notFound } = inputs
  if (ranges === undefined) return undefined
  return async (c, next) => {
    if (!isConsolePath(c.req.path, consoleBasePaths)) return next()
    const address = getRequestClientIp(c)
    return ranges.some((range) => rangeContains(range, address)) ? next() : notFound(c)
  }
}
