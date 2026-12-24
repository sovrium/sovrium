/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { resolveCurrentUserOperand } from '@/domain/models/app/pages/current-user-ref'
import { storedLinksConditionOf } from '@/domain/models/app/tables/stored-links-filter-service'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { recordLanguagesOf } from '../sql/sql-translatable-columns'
import { languageValueDdlOn } from '../sql/translatable-value-sql'
import { compileFilterTree, isCompleteCondition } from '../table-queries/filter-tree'
import { storedLinksDdlCondition } from '../table-queries/linked-records-fragment'
import { viewConditionDdl } from './relative-date-ddl'
import type { Table } from '@/domain/models/app/tables'
import type { View } from '@/domain/models/app/tables/views'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The WHERE and ORDER BY clauses of a table view's stored copy
 * (`generateViewSQL`), compiled from its filters, sorts and grouping as DDL
 * text, where no value can be bound.
 */

/** The engine a view's SQL is written for, and the fields of the table it reads. */
export type ViewScope = {
  readonly dialect: DatabaseDialect
  readonly fields: Table['fields']
  /** The table's config name, from which a many-to-many field's link table is named. */
  readonly name: Table['name']
  /** The app's tables, where a lookup in a filter reads its related field's type. */
  readonly allTables?: readonly Table[]
  /** The instance zone a relative day is read in on PostgreSQL. */
  readonly zone?: string
}

/**
 * What a view's SQL reads for the field `name`: its quoted column, or, for a
 * translatable field, the default language's value out of its map ([internal ref]
 * D8) — a saved view filters, sorts and groups as a query does. The languages
 * come stamped on the field by the schema initializer, default first.
 */
const columnExpression = ({ dialect, fields }: ViewScope, name: string): string => {
  const quoted = quoteSqlIdentifier(name)
  const field = fields.find((candidate) => candidate.name === name)
  const language =
    field !== undefined && declaresTranslatable(field) ? recordLanguagesOf(field)[0] : undefined
  return language === undefined ? quoted : languageValueDdlOn(dialect, quoted, language)
}

/** A condition no row satisfies. */
const NO_ROW_CONDITION = '1 = 0'

/**
 * Generate SQL WHERE clause from view filters.
 *
 * Supports every arm of `ViewFilterNodeSchema` — bare condition (with or
 * without a `value`), `and`, `or`, and arbitrarily nested groups, walked by
 * {@link compileFilterTree}, which reads each literal through the type of the
 * table field it names, then compiled by {@link viewConditionDdl} (DDL, where
 * bound parameters are illegal), a relative date to the database's own clock.
 *
 * A condition on a many-to-many field reads its links as stored
 * (`stored-links-filter-service.ts`): the field has no column.
 *
 * The database's copy of a view is created once, at boot, with no reader: a
 * condition naming one (`owner equals $currentUser.id`) compiles to a condition
 * no row satisfies — never the reference compared as text, and never dropped,
 * which would widen `open AND mine` to every open row. The records API reads
 * the same view for each reader (`viewFiltersForReader`).
 */
export const generateWhereClause = (filters: View['filters'], scope: ViewScope): string => {
  if (!filters) return ''

  // The top level stays unwrapped (`WHERE a AND b`), so a view whose SQL was
  // already right keeps it byte for byte. A condition whose operator needs a
  // value but carries none restricts nothing, as it always has here: compiling
  // it would compare against `undefined` and throw while the view is created.
  const condition = compileFilterTree(
    filters,
    (c) => {
      if (!isCompleteCondition(c)) return undefined
      if (resolveCurrentUserOperand(c.value, undefined).kind !== 'literal') return NO_ROW_CONDITION
      const links = storedLinksConditionOf(c, scope)
      return links === undefined
        ? viewConditionDdl(columnExpression(scope, c.field), c, scope)
        : storedLinksDdlCondition(links, quoteSqlIdentifier('id'))
    },
    { fields: scope.fields }
  )
  return condition === undefined ? '' : `WHERE ${condition}`
}

/**
 * Generate SQL ORDER BY clause from view sorts and groupBy. GroupBy takes
 * precedence: when present, it orders the view and the sorts are not applied.
 */
export const generateOrderByClause = (
  { sorts, groupBy }: Pick<View, 'sorts' | 'groupBy'>,
  scope: ViewScope
): string => {
  const groupByItems = groupBy
    ? [`${columnExpression(scope, groupBy.field)} ${(groupBy.direction || 'asc').toUpperCase()}`]
    : []

  const sortItems =
    sorts && sorts.length > 0 && !groupBy
      ? sorts.map(
          (sort) => `${columnExpression(scope, sort.field)} ${sort.direction.toUpperCase()}`
        )
      : []

  const orderItems = [...groupByItems, ...sortItems]

  return orderItems.length > 0 ? `ORDER BY ${orderItems.join(', ')}` : ''
}
