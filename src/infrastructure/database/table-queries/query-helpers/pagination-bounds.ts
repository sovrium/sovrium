/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page bounds drizzle-orm up to 1.0.0-rc.5 actually emitted.
 *
 * Until rc.5 the query builder silently dropped a negative or `NaN` `limit` and
 * a falsy (`0`, `NaN`) `offset` on PostgreSQL. From rc.6 every value other than
 * `undefined` is emitted verbatim, so `?limit=-1` (which read every row) and
 * `?limit=abc` now fail the query with a SQL error. The two record routes that
 * pass raw query parameters straight to `.limit()` / `.offset()` go through
 * these two functions, which keep the rc.5 reading on both dialects.
 *
 * Input validation belongs to the routes; this only keeps a dependency bump
 * from changing what they return.
 */

/** A limit drizzle would have emitted before rc.6, or `undefined` for "no limit". */
export const emittedLimit = (limit: number | undefined): number | undefined =>
  limit !== undefined && limit >= 0 ? limit : undefined

/** An offset drizzle would have emitted before rc.6, or `undefined` for "none". */
export const emittedOffset = (offset: number | undefined): number | undefined =>
  offset !== undefined && offset !== 0 && !Number.isNaN(offset) ? offset : undefined

/** The two builder methods {@link paginate} applies. */
interface Paginable<Q> {
  readonly limit: (limit: number) => Q
  readonly offset: (offset: number) => Q
}

/**
 * Apply `limit` and `offset` to a dynamic drizzle query exactly as rc.5 did: a
 * bound it would have dropped is not applied.
 */
export const paginate = <Q extends Paginable<Q>>(
  query: Q,
  limit: number | undefined,
  offset: number | undefined
): Q => {
  const limitValue = emittedLimit(limit)
  const offsetValue = emittedOffset(offset)
  const limited = limitValue === undefined ? query : query.limit(limitValue)
  return offsetValue === undefined ? limited : limited.offset(offsetValue)
}
