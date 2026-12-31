/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tables behind the values a record computes: a write to one of them can
 * change what the record shows although nobody wrote to the record. An invoice
 * adding up its payments says another amount once a payment is added.
 *
 * Narrower than the two closures beside it, on purpose. A list reads again
 * after a write to any table it links to (`linked-tables-service.ts`), and a
 * kept answer names every table its definition does
 * (`answer-read-set-service.ts`); a record's own page is drawn again whole, so
 * it follows only what its lookups, rollups and counts are computed from, and
 * a table its record merely links to is not named.
 */

import { formulaInputsOf } from './formula-read-set-service'
import { relatedValueLinksOf, type LookupLink } from './lookup-link-service'
import { filterFieldNames, type ViewFilterNode } from './views/view-read-service'
import type { App } from '@/domain/models/app'

/**
 * Whether the value `link` computes on a record of `table` may be followed for
 * the reader: she may read that value and the table it is computed from. One
 * she may not follow shows her nothing, so naming its table would only
 * disclose it.
 */
export type FollowableLink = (table: string, link: LookupLink) => boolean

/**
 * The fields of the related table `link` computes its value from: the one it
 * copies or adds up, those its `filters` compare, and what each reads when it
 * is a formula.
 */
const fieldsReadBy = ({ relatedTable, relatedField, filters }: LookupLink): ReadonlySet<string> => {
  const compared =
    filters === undefined ? [] : filterFieldNames({ and: [filters as ViewFilterNode] })
  const named = [relatedField, ...compared]
  return new Set(named.flatMap((name) => [name, ...formulaInputsOf(relatedTable, name)]))
}

/**
 * The tables behind the lookups, rollups and counts of `table` that `follows`
 * admits, each once: the table each is computed from, then, while the field it
 * reads there is itself computed from another table, that one too. A formula
 * over such a value reads the same tables, so it adds none. `table` is among
 * them when one of its values is computed from its own other records.
 */
export const tablesBehindRecordOf = (
  app: App,
  table: string,
  follows: FollowableLink = () => true
): readonly string[] => {
  const behind = (
    from: string,
    seen: ReadonlySet<string>,
    fields?: ReadonlySet<string>
  ): readonly string[] =>
    relatedValueLinksOf(app, from).flatMap((link) => {
      const value = `${from}.${link.lookup}`
      const read = fields === undefined || fields.has(link.lookup)
      if (!read || seen.has(value) || !follows(from, link)) return []
      const next = link.relatedTable.name
      return [next, ...behind(next, new Set([...seen, value]), fieldsReadBy(link))]
    })
  return [...new Set(behind(table, new Set()))]
}
