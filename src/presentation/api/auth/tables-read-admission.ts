/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { recordsReadBudgetOf } from './auth-route-utils'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/**
 * Admissions to a caller's records read budget made several reads at a time:
 * a batch of reads (`POST /api/reads`), all of them or none, and a page's
 * planned reads, which reserve its read bound before the draw and hand back
 * after it the units no read used.
 */

/**
 * A records-budget admission that may hand back units it did not use: the
 * instants it recorded are its own (the caller's key, the one instant it
 * recorded them at, how many), and {@link TablesReadAdmission.release} removes
 * only those. Held in memory by the request that was admitted, never sent
 * anywhere, so only the server can release, and only what it was charged.
 */
export interface TablesReadAdmission {
  /**
   * Hand back at most `unused` of this admission's units (never more than it
   * recorded and has not handed back yet, never an instant another request
   * recorded), and return how many were handed back. Harmless once the window
   * has moved past them.
   */
  readonly release: (unused: number) => number
}

/** The answer to an admission: admitted (with its release), or the seconds until it would fit. */
export type TablesReadsVerdict =
  | { readonly admitted: true; readonly admission: TablesReadAdmission }
  | { readonly admitted: false; readonly retryAfterSeconds: number }

/** An admission that recorded nothing: nothing to hand back. */
const NOTHING_RECORDED: TablesReadAdmission = { release: () => 0 }

/**
 * Spend `reads` record reads of the caller's budget at once, all of them or
 * none, and say how to hand back the ones that turn out unused (the page data
 * plan reserves its page's read bound before the draw and releases the rest
 * after it). Refused, it spends nothing. `env` sets the budget's size and window.
 */
export const admitTablesReadsReleasable = (
  callerKey: string,
  reads: number,
  env: ProcessEnvShape,
  now: number = Date.now()
): TablesReadsVerdict => {
  const budget = recordsReadBudgetOf(callerKey, env)
  if (budget === undefined || reads <= 0) return { admitted: true, admission: NOTHING_RECORDED }
  const { limiter, key, config } = budget
  const { windowMs, maxRequests } = config
  const recent = limiter.getRecent(key, windowMs, now)
  const excess = recent.length + reads - maxRequests
  if (excess <= 0) {
    Array.from({ length: reads }).forEach(() => limiter.record(key, config, now))
    const recorded = { left: reads }
    return {
      admitted: true,
      admission: {
        release: (unused) => {
          const released = limiter.release(key, now, Math.min(unused, recorded.left))
          recorded.left -= released
          return released
        },
      },
    }
  }
  // The batch fits once `excess` of the reads in the window have left it; a
  // batch larger than the whole budget waits a whole window.
  const freedAt = recent.toSorted((a, b) => a - b)[excess - 1]
  const waitMs = freedAt === undefined ? windowMs : freedAt + windowMs - now
  return { admitted: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) }
}

/**
 * Spend `reads` record reads of the caller's budget at once, all of them or
 * none, as a batch of reads must (`POST /api/reads`): `undefined` once spent,
 * or the whole seconds (at least 1) until the batch would fit, having spent
 * nothing. Each read draws on the budget its `GET` draws on, under `env`.
 */
export const admitTablesReads = (
  callerKey: string,
  reads: number,
  env: ProcessEnvShape,
  now: number = Date.now()
): number | undefined => {
  const verdict = admitTablesReadsReleasable(callerKey, reads, env, now)
  return verdict.admitted ? undefined : verdict.retryAfterSeconds
}
