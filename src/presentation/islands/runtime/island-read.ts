/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The transport of an island's read: a credentialed `GET` of one address of
 * this app.
 *
 * An island never reads with a fetch of its own (`sovrium/no-island-read-fetch`):
 * it asks through a planned query (`planned-query.ts`), whose `meta` says what
 * the answer depends on, and the query's `queryFn` asks through this. What the
 * read is FOR is the query's business; this only sends it.
 *
 * Unlike `coalesced-read.ts`, a read here never joins another one in flight:
 * a re-read after a write must postdate the write, so each call is its own
 * request.
 */

/**
 * What a read carries besides its address: the caller's cancel, and the answer
 * it accepts. `signal` is required so no read forgets it: a query's own
 * (`queryFn`'s context), aborted when its reader leaves or a newer question
 * replaces it; `undefined` only for a read no reader can leave.
 */
export interface IslandReadOptions {
  readonly signal: AbortSignal | undefined
  readonly accept?: string
}

/** A credentialed `GET` of `address`, cancelled with `signal`. */
export const readAddress = (address: string, options: IslandReadOptions): Promise<Response> =>
  fetch(address, {
    credentials: 'include',
    signal: options.signal ?? null,
    ...(options.accept === undefined ? {} : { headers: { Accept: options.accept } }),
  })
