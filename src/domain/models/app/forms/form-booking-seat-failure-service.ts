/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a failed attempt to write a booking's seat means, read from the
 * driver's error beneath whatever the write path wrapped it in (a create's
 * unique-violation error, an update's database error alike):
 *
 * - `seat-taken`: the unique index over the start and the seat refused it
 *   (PostgreSQL `23505` naming that index; SQLite `UNIQUE constraint failed`
 *   naming those two columns): the next seat is tried;
 * - `retry`: a deadlock (`40P01`) or a serialisation failure (`40001`): the
 *   whole change is tried once more, then answered as a seat taken;
 * - `other`: anything else, a violation of another index included, which
 *   keeps its own answer.
 */

import {
  collectCauseChain,
  driverErrorCodeOf,
  findConstraintViolation,
  findViolatedIndexName,
} from '@/domain/errors/driver-failure'

export type SeatClaimFailure = 'seat-taken' | 'retry' | 'other'

/** The table and the two columns the seat index covers. */
export interface SeatIndex {
  readonly table: string
  readonly start: string
  readonly seat: string
}

const RETRIED_SQLSTATES: ReadonlySet<string> = new Set(['40P01', '40001'])

const SQLITE_UNIQUE = /UNIQUE constraint failed: ([^\n]+)/

/** The columns a SQLite unique refusal names, as `table.column`. */
const sqliteColumns = (message: string): ReadonlySet<string> =>
  new Set(
    (SQLITE_UNIQUE.exec(message)?.[1] ?? '')
      .split(',')
      .map((column) => column.trim())
      .filter((column) => column !== '')
  )

/** Whether a SQLite message is the seat index's refusal: those two columns, and no other. */
const isSqliteSeatRefusal = (message: unknown, index: SeatIndex): boolean => {
  if (typeof message !== 'string' || !SQLITE_UNIQUE.test(message)) return false
  const columns = sqliteColumns(message)
  return (
    columns.size === 2 &&
    columns.has(`${index.table}.${index.start}`) &&
    columns.has(`${index.table}.${index.seat}`)
  )
}

/** What a failed seat write means. */
export const seatClaimFailure = (failure: unknown, index: SeatIndex): SeatClaimFailure => {
  if (findConstraintViolation(failure) === 'unique') {
    const named = findViolatedIndexName(failure) ?? ''
    const prefix = `uq_${index.table}_${index.start}_${index.seat}`
    const sqlite = collectCauseChain(failure).some((node) =>
      isSqliteSeatRefusal(node.message, index)
    )
    return named.startsWith(prefix) || sqlite ? 'seat-taken' : 'other'
  }
  const state = driverErrorCodeOf(failure)
  return state !== undefined && RETRIED_SQLSTATES.has(state) ? 'retry' : 'other'
}
