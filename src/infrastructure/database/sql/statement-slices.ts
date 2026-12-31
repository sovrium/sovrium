/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a long list of ids is sent to the database: in slices one statement can
 * bind, and one statement after the other, as statements sharing one
 * transaction must run.
 */

import { sql, type SQL } from 'drizzle-orm'

/** Largest list one statement binds, well inside both engines' parameter limits. */
export const STATEMENT_SLICE = 500

/** `items` in slices of at most {@link STATEMENT_SLICE}, one statement each; none for no items. */
export const chunksOf = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / STATEMENT_SLICE) }, (_, index) =>
    items.slice(index * STATEMENT_SLICE, (index + 1) * STATEMENT_SLICE)
  )

/**
 * `each` over `items`, one at a time: the statements share one transaction,
 * which runs them in turn.
 */
export const inTurn = <T, R>(
  items: readonly T[],
  each: (item: T) => Promise<R>
): Promise<readonly R[]> =>
  items.reduce<Promise<readonly R[]>>(
    async (previous, item) => [...(await previous), await each(item)],
    Promise.resolve([])
  )

/** The values of an `IN (…)`, each bound. */
export const inList = (values: readonly string[]): Readonly<SQL> =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )
