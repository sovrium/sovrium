/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records API's day window ceiling, written once: what the read answers
 * (`calendar-day-window.ts`), what its parameters accept
 * (`day-window-validation.ts`) and what a calendar asks for read the same
 * number. Kept free of imports, so a browser island may import it whole.
 */

/**
 * The most records one day answers, whatever the caller names: a day holding
 * more is counted whole and read on, page by page, with `day=` and `offset`.
 */
export const MAX_RECORDS_PER_DAY = 100

/** How many records of a day a read carries for `asked`: the ceiling when absent or above it. */
export const boundedPerDay = (asked: number | undefined): number =>
  Math.min(asked ?? MAX_RECORDS_PER_DAY, MAX_RECORDS_PER_DAY)

/** What a day window was asked: one `day` from `offset`, `limit` records, else each day's first `perDay`. */
export interface DayWindowAsked {
  readonly day?: string | undefined
  readonly perDay?: number | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
}

/** The page a day window's answer is, as a records list's `pagination` block says it. */
export interface DayWindowPage {
  readonly page: number
  readonly limit: number
  readonly offset: number
  readonly total: number
  readonly totalPages: number
  readonly hasNextPage: boolean
  readonly hasPreviousPage: boolean
}

/** The offset a day's page starts at: the one asked, a whole number, never below zero. */
export const dayOffsetOf = (asked: number | undefined): number =>
  Math.max(0, Math.trunc(asked ?? 0))

/**
 * The page a day window's answer is, `total` the records it counts. A
 * period's answer is one page as wide as the most records it answers for a
 * day, an offset unread; a day's answer is a page of that day's list, `total`
 * the day's count, from the offset asked.
 */
export const dayWindowPage = (asked: DayWindowAsked, total: number): DayWindowPage => {
  if (asked.day === undefined) {
    const limit = boundedPerDay(asked.perDay)
    return {
      ...{ page: 1, limit, offset: 0, total, totalPages: 1 },
      ...{ hasNextPage: false, hasPreviousPage: false },
    }
  }
  const limit = boundedPerDay(asked.limit)
  const offset = dayOffsetOf(asked.offset)
  return {
    ...{ page: Math.floor(offset / limit) + 1, limit, offset, total },
    totalPages: Math.ceil(total / limit),
    hasNextPage: offset + limit < total,
    hasPreviousPage: offset > 0,
  }
}
