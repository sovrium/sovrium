/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readKeyOfAddress } from '@/domain/models/api/tables/read-key'

/**
 * A page's reads its page stopped waiting for, as the page's
 * dispatch tells the reads it sends in process: written on the `env` those
 * reads are handed, only once the page stops waiting for one of them, so a
 * page whose reads were all in time carries nothing here and its reads look
 * nothing up. Only this process can set it: no header, query or body puts a
 * symbol on a handler's `env`.
 */
const LATE_PAGE_READS: unique symbol = Symbol('sovrium.late-page-reads')

/** The keys of the reads the page stopped waiting for, and when its own wait ends. */
interface LatePageReads {
  readonly keys: Set<string>
  readonly until: AbortSignal
}

/**
 * What to hold, by read key, for the page's reads that settled before the page
 * said whether it stopped waiting for them: called with the page's own wait
 * the moment it says it stopped, never otherwise.
 */
const HOLDS_ONCE_LATE: unique symbol = Symbol('sovrium.holds-once-late')

type LateEnv = {
  [LATE_PAGE_READS]?: LatePageReads
  [HOLDS_ONCE_LATE]?: Map<string, (until: AbortSignal) => void>
}

/**
 * Note on `env`, the one every read of a page's dispatch is handed, that the
 * page stopped waiting for the reads `keys` until `until` (the page's own wait).
 * Nothing is noted once that wait has ended: nobody would be handed them.
 */
export const noteUnwaited = (
  env: object,
  keys: readonly string[],
  until: AbortSignal | undefined
): void => {
  if (until === undefined || until.aborted) return
  const late = env as LateEnv
  const known = late[LATE_PAGE_READS] ?? { keys: new Set<string>(), until }
  late[LATE_PAGE_READS] = known
  const holds = late[HOLDS_ONCE_LATE]
  keys.forEach((address) => {
    const key = readKeyOfAddress(address)
    known.keys.add(key)
    const hold = holds?.get(key)
    holds?.delete(key)
    hold?.(until)
  })
}

/**
 * Leave on `env`, for the read `readKey` that settled before its page said
 * whether it stopped waiting for it, what to hold if the page says so later
 * ({@link noteUnwaited}).
 */
export const holdOnceNotedLate = (
  env: object,
  readKey: string,
  hold: (until: AbortSignal) => void
): void => {
  const late = env as LateEnv
  const holds = late[HOLDS_ONCE_LATE] ?? new Map<string, (until: AbortSignal) => void>()
  late[HOLDS_ONCE_LATE] = holds
  holds.set(readKey, hold)
}

/**
 * When the page that sent the read `readKey` stops waiting, if it stopped
 * waiting for this read already: its answer is then held for its island until
 * that moment. `undefined` for every read its page waited for, and for every
 * read no page sent.
 */
export const unwaitedUntil = (env: unknown, readKey: string): AbortSignal | undefined => {
  if (typeof env !== 'object' || env === null) return undefined
  const late = (env as LateEnv)[LATE_PAGE_READS]
  return late !== undefined && late.keys.has(readKey) ? late.until : undefined
}
