/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The order the erasure deletes a person's authored rows in, table by table:
 * a table whose relationship columns point at another table is swept BEFORE
 * that table, so a row of hers that links to another row of hers never stops
 * the delete of the row it links to (the database refuses to delete a row
 * other rows still point at).
 */

/** One relationship column stored in a table: the column, and the table it points at. */
export interface StoredLink {
  readonly column: string
  readonly table: string
}

/** A table as the order reads it: its name, and the links its rows store. */
export interface LinkedTable {
  readonly name: string
  readonly links: readonly StoredLink[]
}

/**
 * The groups her rows are deleted in, one after the other. A group is one
 * table, or the tables of a cycle of links, whose rows are deleted together:
 * no link is ever emptied first, since a required one cannot be.
 */
export interface DeletionPlan {
  /** Every table once, each group after every group holding a table that links into it. */
  readonly groups: ReadonlyArray<readonly string[]>
}

/** The relationship fields of a config table that store a column pointing at a table. */
export const storedLinksOf = (
  fields: ReadonlyArray<{
    readonly name: string
    readonly type: string
    readonly relatedTable?: unknown
    readonly relationType?: unknown
  }>
): readonly StoredLink[] =>
  fields.flatMap((field) =>
    field.type === 'relationship' &&
    typeof field.relatedTable === 'string' &&
    field.relationType !== 'one-to-many' &&
    field.relationType !== 'many-to-many'
      ? [{ column: field.name, table: field.relatedTable }]
      : []
  )

/**
 * Children first: a table is deleted after every table linking to it. Tables
 * that link to each other, directly or through others (a cycle), form one
 * group deleted together, each table in config order. A link of a table to
 * itself orders nothing: one statement deletes both rows, and the database
 * checks the link at its end. Groups nothing orders keep the config order.
 */
export const deletionPlanOf = (tables: readonly LinkedTable[]): DeletionPlan => {
  const names = tables.map((table) => table.name)
  const targets = new Map(
    tables.map((table) => [
      table.name,
      table.links
        .map((link) => link.table)
        .filter((target) => target !== table.name && names.includes(target)),
    ])
  )
  const reachable = (from: readonly string[], seen: ReadonlySet<string>): ReadonlySet<string> => {
    const fresh = from.filter((name) => !seen.has(name))
    return fresh.length === 0
      ? seen
      : reachable(
          fresh.flatMap((name) => targets.get(name) ?? []),
          new Set([...seen, ...fresh])
        )
  }
  const reach = new Map(names.map((name) => [name, reachable(targets.get(name) ?? [], new Set())]))
  const groupOf = (name: string) =>
    names.filter(
      (other) => other === name || (reach.get(name)?.has(other) && reach.get(other)?.has(name))
    )
  const groups = names.reduce<ReadonlyArray<readonly string[]>>(
    (found, name) =>
      found.some((group) => group.includes(name)) ? found : [...found, groupOf(name)],
    []
  )
  // A group waits for every other group holding a table that links into one of its tables.
  const waitsFor = (group: readonly string[], other: readonly string[]) =>
    other !== group &&
    other.some((name) => targets.get(name)?.some((target) => group.includes(target)))
  // The groups' links form no cycle, so while any is left, one is ready.
  const order = (done: ReadonlyArray<readonly string[]>): ReadonlyArray<readonly string[]> => {
    const ready = groups.find(
      (group) =>
        !done.includes(group) &&
        groups.every((other) => done.includes(other) || !waitsFor(group, other))
    )
    return ready === undefined ? done : order([...done, ready])
  }
  const ordered = order([])
  return { groups: ordered }
}
