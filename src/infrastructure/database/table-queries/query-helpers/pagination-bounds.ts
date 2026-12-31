/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page bounds a list query is given.
 *
 * drizzle-orm emits every value other than `undefined` verbatim, so a negative
 * or `NaN` `limit` fails the query with a SQL error. The two record routes that
 * pass raw query parameters straight to `.limit()` / `.offset()` go through
 * these two functions, which drop a negative or `NaN` `limit` and a falsy (`0`,
 * `NaN`) `offset` on both dialects.
 *
 * Input validation belongs to the routes.
 */

/** A limit the query can carry, or `undefined` for "no limit". */
export const emittedLimit = (limit: number | undefined): number | undefined =>
  limit !== undefined && limit >= 0 ? limit : undefined

/** An offset the query can carry, or `undefined` for "none". */
export const emittedOffset = (offset: number | undefined): number | undefined =>
  offset !== undefined && offset !== 0 && !Number.isNaN(offset) ? offset : undefined

/** The two builder methods {@link paginate} applies. */
interface Paginable<Q> {
  readonly limit: (limit: number) => Q
  readonly offset: (offset: number) => Q
}

/**
 * Apply `limit` and `offset` to a dynamic drizzle query: a bound the two
 * functions above drop is not applied.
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
