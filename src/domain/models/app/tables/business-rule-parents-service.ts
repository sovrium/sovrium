/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a table's business rules read beside the one written: the parent
 * a `<relationship>.<column>` leaf follows (a line reading `invoice.status`).
 *
 * A rule is only true of a write if the parent it read still stands as read
 * when the write lands. So the write holds the parents it names until it
 * commits, and is judged on them once held; these helpers say which they are.
 */

import { ruleWhensOf } from './business-rule-service'
import { chainLeavesOf, resolveRowRuleChain } from './row-rule-chain-service'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** A relationship the rules of a table read through, and the table it points to. */
export interface RuleParent {
  readonly relation: string
  readonly relatedTable: string
}

/** The rows one write names its parents by: as it stands, and the fields it sends. */
interface ParentNamingWrite {
  readonly existing?: Row
  readonly change: Row
}

/** The ids of the parents some writes name, by the relationship naming them. */
export type NamedParents = ReadonlyMap<string, ReadonlySet<string>>

/** Every relationship the business rules of `tableName` read a parent through, each once. */
export const ruleParentsOf = (app: App, tableName: string): readonly RuleParent[] => {
  const tables = app.tables ?? []
  const table = tables.find((candidate) => candidate.name === tableName)
  if (table === undefined) return []
  const parents = ruleWhensOf(table)
    .flatMap(chainLeavesOf)
    .flatMap((leaf): readonly RuleParent[] => {
      const chain = resolveRowRuleChain(table, tables, leaf.field)
      return 'refusal' in chain
        ? []
        : [{ relation: chain.relation, relatedTable: chain.relatedTable }]
    })
  return [...new Map(parents.map((parent) => [parent.relation, parent])).values()]
}

/** The id a relationship value names; a blank names nothing. */
const idNamed = (value: unknown): readonly string[] =>
  (typeof value === 'string' && value !== '') || typeof value === 'number' ? [String(value)] : []

/**
 * The parents `writes` name through each of `parents`: the one a row hangs
 * under and the one a write moves it to, for a lock reads the first and a
 * validation the second.
 */
export const parentsNamedBy = (
  parents: readonly RuleParent[],
  writes: readonly ParentNamingWrite[]
): NamedParents =>
  new Map(
    parents.map(({ relation }) => [
      relation,
      new Set(
        writes.flatMap((write) => [
          ...idNamed(write.existing?.[relation]),
          ...idNamed(write.change[relation]),
        ])
      ),
    ])
  )

/** Whether every parent `named` was among those `held`. */
export const everyParentHeld = (named: NamedParents, held: NamedParents): boolean =>
  [...named].every(([relation, ids]) =>
    [...ids].every((id) => held.get(relation)?.has(id) === true)
  )
