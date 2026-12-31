/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The filters an authorised query of an outside table is built from: what the
 * caller asked for, held to the fields she may read, and her row rules.
 */

import { ValidationError } from '@/domain/errors/validation-error'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type { AuthorisedSort } from '@/application/ports/repositories/tables/table-source'
import type { projectRowRule } from '@/domain/models/app/tables/row-level-rule-projection-service'

/** The leaf fields of a filter tree. */
const leafFieldsOf = (node: QueryFilterNode): readonly string[] => {
  if ('and' in node) return node.and.flatMap(leafFieldsOf)
  if ('or' in node) return node.or.flatMap(leafFieldsOf)
  return [node.field]
}

/** A caller's filter or sort naming a field she may not read steers on nothing she may see. */
export const refuseUnreadable = (
  readable: ReadonlySet<string>,
  filter: QueryFilterNode | undefined,
  sort: readonly AuthorisedSort[]
): Readonly<ValidationError> | undefined => {
  const named = [...(filter === undefined ? [] : leafFieldsOf(filter)), ...sort.map((s) => s.field)]
  const unknown = named.find((field) => !readable.has(field))
  return unknown === undefined ? undefined : new ValidationError(`Unknown field: ${unknown}`)
}

/**
 * A verb's own row rule as a filter: absent when the table declares none or the
 * caller is unrestricted, `'refused'` when it admits no row for her.
 */
export const verbRuleFilter = (
  clause: ReturnType<typeof projectRowRule>
): QueryFilterNode | undefined | 'refused' => {
  if (clause === 'bypass' || clause === 'no-rlp') return undefined
  if (clause === 'empty' || clause === undefined) return 'refused'
  return clause
}

/** Both filters, ANDed; either may be absent. */
export const andFilters = (
  ...nodes: readonly (QueryFilterNode | undefined)[]
): QueryFilterNode | undefined => {
  const present = nodes.filter((node): node is QueryFilterNode => node !== undefined)
  if (present.length === 0) return undefined
  return present.length === 1 ? present[0] : { and: present }
}
