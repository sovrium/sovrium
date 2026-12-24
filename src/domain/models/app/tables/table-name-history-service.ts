/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table name kept in a record the engine may never rewrite, read as the
 * table it names today.
 *
 * Each migration records the config's tables, every one with its `id` and its
 * name. A rename under an id is read between two consecutive snapshots the way
 * the migration made it: the same id, written by the author in both
 * snapshots, carries a new name, the old name is gone from the newer snapshot
 * and the new name was absent from the older one. An id given by position
 * never renames: a table replaced at the same place is a drop and an add. A
 * snapshot that does not say which ids were written (recorded before it did)
 * reads every id as written. A table added before the others, which shifts
 * ids given by position, renames nothing: every name it shifted is still there.
 *
 * A stored name is read in the snapshot in force when the record was written,
 * then followed through every later rename, so a name a different table took
 * afterwards is never confused with it. A name that leaves the config without
 * a rename names no table any more.
 */

/** A table as a snapshot recorded it: its name, and its id when it carried one. */
export interface HistoryTable {
  readonly id?: number | string
  readonly name: string
}

/**
 * One recorded migration: when it was applied, when known, its tables, and the
 * ids among theirs the author wrote, when the snapshot says.
 */
export interface TableNameSnapshot {
  readonly appliedAtMs?: number
  readonly tables: readonly HistoryTable[]
  readonly authoredIds?: readonly (number | string)[]
}

/** The two readings of a stored table name. */
export interface TableNameHistory {
  /**
   * The table `stored` names today, for a record written at `writtenAtMs`; or
   * `undefined` when it names no table any more. A name no snapshot ever held
   * is answered as it is.
   */
  readonly currentNameOf: (stored: string, writtenAtMs?: number) => string | undefined
  /** Every name a record may hold for the table called `current` today, itself first. */
  readonly storedNamesOf: (current: string) => readonly string[]
}

type Step = Pick<TableNameSnapshot, 'tables' | 'authoredIds'>

/** Whether `id` was written by the author in `step`; a step that does not say reads it as written. */
const writtenIn = (step: Step, id: string): boolean =>
  step.authoredIds === undefined || step.authoredIds.some((authored) => String(authored) === id)

/** The renames from `before` to `after`: old name to new name. */
const renamesBetween = (before: Step, after: Step): ReadonlyMap<string, string> => {
  const namesBefore = new Set(before.tables.map((table) => table.name))
  const namesAfter = new Set(after.tables.map((table) => table.name))
  const byId = (step: Step) =>
    Map.groupBy(
      step.tables.filter((table) => table.id !== undefined),
      (table) => String(table.id)
    )
  const afterById = byId(after)
  return new Map(
    [...byId(before)].flatMap(([id, [table, ...others]]) => {
      const [next, ...othersAfter] = afterById.get(id) ?? []
      if (table === undefined || next === undefined || others.length + othersAfter.length > 0) {
        return []
      }
      const renamed =
        writtenIn(before, id) &&
        writtenIn(after, id) &&
        table.name !== next.name &&
        !namesAfter.has(table.name) &&
        !namesBefore.has(next.name)
      return renamed ? [[table.name, next.name] as const] : []
    })
  )
}

/** The step a record written at `writtenAtMs` was written under; a snapshot of unknown time is older. */
const stepInForce = (snapshots: readonly TableNameSnapshot[], writtenAtMs: number): number =>
  snapshots.reduce(
    (found, snapshot, index) =>
      (snapshot.appliedAtMs ?? Number.NEGATIVE_INFINITY) <= writtenAtMs ? index : found,
    0
  )

/**
 * The reading of every stored table name through `snapshots`, oldest first,
 * up to `current`, the tables the config declares today (with the ids among
 * them the author wrote, when known).
 */
export const tableNameHistory = (
  snapshots: readonly TableNameSnapshot[],
  current: readonly HistoryTable[],
  currentAuthoredIds?: readonly (number | string)[]
): TableNameHistory => {
  const steps: readonly Step[] = [
    ...snapshots,
    currentAuthoredIds === undefined
      ? { tables: current }
      : { tables: current, authoredIds: currentAuthoredIds },
  ]
  const holds = steps.map((step) => new Set(step.tables.map((table) => table.name)))
  const renames = steps
    .slice(1)
    .map((step, index) => renamesBetween(steps[index] ?? { tables: [] }, step))

  /** `name`, held at step `from`, followed through every later step. */
  const follow = (name: string, from: number): string | undefined =>
    renames.slice(from).reduce<string | undefined>((held, moves, offset) => {
      if (held === undefined) return undefined
      const moved = moves.get(held) ?? held
      return holds[from + offset + 1]?.has(moved) === true ? moved : undefined
    }, name)

  /** The step to read `stored` from: the one in force, else the nearest that held it. */
  const startOf = (stored: string, writtenAtMs: number | undefined): number | undefined => {
    const held = holds.flatMap((names, index) => (names.has(stored) ? [index] : []))
    if (held.length === 0) return undefined
    if (writtenAtMs === undefined) return held.at(-1)
    const inForce = stepInForce(snapshots, writtenAtMs)
    return held.find((index) => index >= inForce) ?? held.at(-1)
  }

  const currentNameOf = (stored: string, writtenAtMs?: number): string | undefined => {
    const start = startOf(stored, writtenAtMs)
    return start === undefined ? stored : follow(stored, start)
  }

  const storedNamesOf = (name: string): readonly string[] => {
    const formers = holds.flatMap((names, index) =>
      [...names].filter((held) => held !== name && follow(held, index) === name)
    )
    return [name, ...new Set(formers)]
  }

  return { currentNameOf, storedNamesOf }
}
