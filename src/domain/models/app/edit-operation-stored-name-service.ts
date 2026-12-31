/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name something new is stored under. A name the database keeps for itself
 * ("Order", "Where", "Values") is an ordinary name for a person: it is shown as
 * she said it, by its label, and stored under another name.
 */

import { storedNameOf } from '@/domain/kernel/matching/business-name-match'
import {
  isReservedSqlKeyword,
  isRowBookkeepingColumnName,
} from '@/domain/kernel/sql/database-identifier'

/** `stored`, or the first `stored_2`, `stored_3`… that is free. */
const freeOf = (stored: string, taken: readonly string[]): string =>
  taken.includes(stored)
    ? `${stored}_${String(
        Array.from({ length: taken.length + 1 }, (_, index) => index + 2).find(
          (number) => !taken.includes(`${stored}_${String(number)}`)
        ) ?? taken.length + 2
      )}`
    : stored

/** The name a detail called `said` is stored under, beside the names `taken`. */
export const storedDetailNameOf = (
  said: string,
  taken: readonly string[] = []
): string | undefined => {
  const stored = storedNameOf(said)
  return stored !== undefined &&
    (isReservedSqlKeyword(stored) || isRowBookkeepingColumnName(stored))
    ? freeOf(`${stored}_detail`, taken)
    : stored
}

/** The name a kind of thing called `said`, in the plural, is stored under. */
export const storedKindNameOf = (said: string): string | undefined => {
  const stored = storedNameOf(said)
  return stored !== undefined && isReservedSqlKeyword(stored) ? `${stored}_list` : stored
}
