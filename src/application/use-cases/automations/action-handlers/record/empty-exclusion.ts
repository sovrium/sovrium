/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A condition that leaves out nothing, in the filter of a record step that
 * changes records.
 *
 * `notIn` with an empty list, or with a reference that rendered to nothing,
 * leaves out no record: a `delete` or an `update` would take every record that
 * holds a value. Such a step fails before any record is touched, whatever the
 * type of the field. A step that only reads keeps the condition's reading. A
 * many-to-many link is judged beside its own rule, in `link-conditions.ts`.
 */

import { UncompilableFilterOperatorError } from '@/domain/errors'
import { LIST_NON_MEMBER_OPERATOR } from '@/domain/kernel/matching/held-values'
import {
  filterConditionFit,
  filterFieldTypeOf,
} from '@/domain/models/app/tables/filter-value-fit-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { filterLeaves, type FilterLeaf } from './filter-shape'
import type { QueryFilter } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/** Nothing to leave out: no value, blank text, or an empty list written as text. */
const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || ['', '[]'].includes(String(value).trim())

/** Whether every value of a condition is blank; a list of none is. */
const comparesNothing = (value: unknown): boolean =>
  Array.isArray(value) ? value.every(isBlank) : isBlank(value)

/**
 * Whether a blank `notEquals` on `field` can only be a value that went missing:
 * a record's own id, a relationship, or a number, a date or a checkbox, none of
 * which ever holds blank text. On a text field it reads "holds a value".
 */
const neverHoldsBlank = (app: App, tableName: string, field: string): boolean => {
  if (field === 'id') return true
  const table = findTableByName(app.tables, tableName)
  if (table === undefined) return false
  const type = filterFieldTypeOf(table, app.auth?.scopeTables)(field)
  return type === 'relationship' || filterConditionFit(type, 'notEquals', '') !== 'fits'
}

/** Whether `field` is a many-to-many link of `tableName`. */
const isManyToMany = (app: App, tableName: string, field: string): boolean => {
  const declared = findTableByName(app.tables, tableName)?.fields.find(({ name }) => name === field)
  return (
    (declared as { readonly relationType?: string } | undefined)?.relationType === 'many-to-many'
  )
}

const leavesOutNothing = (app: App, tableName: string, leaf: FilterLeaf): boolean => {
  const { field, operator, value } = leaf
  if (isManyToMany(app, tableName, field)) return false
  if (operator === 'notIn' || operator === LIST_NON_MEMBER_OPERATOR) return comparesNothing(value)
  // `notEquals` with no value at all keeps no record: only blank text would keep them all.
  return (
    operator === 'notEquals' &&
    typeof value === 'string' &&
    isBlank(value) &&
    neverHoldsBlank(app, tableName, field)
  )
}

/** The refusal of the first condition of `filter` that leaves out nothing, or `undefined`. */
export const emptyExclusionRefusal = (
  app: App,
  tableName: string,
  filter: QueryFilter
): Readonly<UncompilableFilterOperatorError> | undefined => {
  const leaf = filterLeaves(filter).find((candidate) => leavesOutNothing(app, tableName, candidate))
  if (leaf === undefined) return undefined
  // A condition on a list field was rewritten, and no longer says which of the two it was.
  const operator = leaf.operator === LIST_NON_MEMBER_OPERATOR ? 'notIn' : leaf.operator
  return new UncompilableFilterOperatorError(
    `filter on field '${leaf.field}': the value to leave out is empty, so no record would be left out`,
    operator,
    leaf.field
  )
}
