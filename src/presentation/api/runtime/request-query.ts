/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Context } from 'hono'

/**
 * The entries of `record` whose value is present.
 *
 * Hono types the whole-query record as possibly holding `undefined` values. At
 * runtime an absent parameter is simply absent, so this keeps every parameter
 * the address carries and only narrows the type the rest of the engine reads.
 */
const presentEntries = <V>(
  record: Readonly<Record<string, V | undefined>>
): Readonly<Record<string, V>> =>
  Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, V] => entry[1] !== undefined)
  )

/**
 * Every query parameter of the request, by name, with its first value (an
 * empty string for a bare `?name`). The one place a route reads the whole query.
 */
export const readRequestQuery = (c: Context): Readonly<Record<string, string>> =>
  presentEntries(c.req.query())

/**
 * Every query parameter of the request, by name, with all of its values in
 * address order.
 */
export const readRequestQueries = (c: Context): Readonly<Record<string, readonly string[]>> =>
  presentEntries(c.req.queries())
