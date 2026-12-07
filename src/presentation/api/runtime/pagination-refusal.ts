/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_PAGE_SIZE } from '@/domain/models/api/common'

/** A `limit` or `offset` value the response contract can actually carry. */
const isBoundedInteger = (raw: string, min: number, max: number): boolean => {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
}

/**
 * The sentence refusing a `limit` or `offset` the response contract cannot
 * carry, or `undefined` when both are acceptable.
 *
 * It takes the values as the caller spelled them, so every surface that lists
 * records refuses the same values in the same words: the records API reads
 * them from its query string (`api/tables/pagination-validation.ts`), the MCP
 * list tool from its arguments. Why it refuses rather than clamps is written
 * beside the records API's guard.
 *
 * An absent parameter is always acceptable: the defaults are applied
 * downstream (`DEFAULT_PAGE_SIZE`, offset `0`).
 */
export function paginationRefusal(
  limit: string | undefined,
  offset: string | undefined
): string | undefined {
  if (limit !== undefined && limit !== '' && !isBoundedInteger(limit, 1, MAX_PAGE_SIZE))
    return `Invalid limit: ${limit}. Must be an integer between 1 and ${MAX_PAGE_SIZE}.`
  if (
    offset !== undefined &&
    offset !== '' &&
    !isBoundedInteger(offset, 0, Number.MAX_SAFE_INTEGER)
  )
    return `Invalid offset: ${offset}. Must be an integer of 0 or greater.`
  return undefined
}

/**
 * {@link paginationRefusal} for values handed over as tool arguments rather
 * than a query string: each is read as the caller wrote it (`0`, `2.5`, `-1`).
 */
export const paginationArgumentsRefusal = (limit: unknown, offset: unknown): string | undefined =>
  paginationRefusal(spelled(limit), spelled(offset))

const spelled = (value: unknown): string | undefined =>
  value === undefined || value === null ? undefined : String(value)
