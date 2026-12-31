/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The calls an import is sent in: at most so many rows each, in the order that
 * lets a row name another one. The new rows go first, then the records they
 * may complete.
 */

import type { ImportPlan, ImportStrategy, PlannedRow } from './import-plan-service'

export interface ImportPart {
  readonly strategy: ImportStrategy
  readonly rows: readonly number[]
}

const inChunks = (rows: readonly number[], size: number): readonly (readonly number[])[] =>
  Array.from({ length: Math.ceil(rows.length / size) }, (_, index) =>
    rows.slice(index * size, (index + 1) * size)
  )

/** Where each part starts when a row may not travel with a row it names. */
const apart = (rows: readonly PlannedRow[], size: number): readonly (readonly number[])[] => {
  const place = new Map(rows.map(({ row }, index) => [row, index]))
  const starts = rows.reduce<readonly number[]>(
    (found, { pending }, index) => {
      const start = found.at(-1) ?? 0
      const named = pending.some(
        ({ to }) => to.kind === 'row' && (place.get(to.row) ?? -1) >= start
      )
      return named || index - start >= size ? [...found, index] : found
    },
    [0]
  )
  return starts.map((start, index) => rows.slice(start, starts[index + 1]).map(({ row }) => row))
}

/**
 * The parts a plan is sent in. An overwriting import matches each row where it
 * is written, so a row naming another one waits for the next part.
 */
export const importPartsOf = (
  plan: ImportPlan,
  strategy: ImportStrategy,
  size: number
): readonly ImportPart[] => {
  if (plan.added.length === 0 && plan.completed.length === 0) return []
  if (strategy === 'overwrite') {
    return apart(plan.added, size).map((rows) => ({ strategy, rows }))
  }
  const added = inChunks(
    plan.added.map(({ row }) => row),
    size
  )
  const completed = inChunks(
    plan.completed.map(({ row }) => row),
    size
  )
  return [
    ...added.map((rows) => ({ strategy: 'create' as const, rows })),
    ...completed.map((rows) => ({ strategy: 'match' as const, rows })),
  ]
}
