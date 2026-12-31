/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { junctionKeyColumns } from '../sql/sql-junction-tables'
import { escapeSqlString } from '../sql/sql-utils'
import type { StoredLinksValue } from '@/domain/models/app/tables/stored-links-filter-service'

/**
 * A condition on the links as stored (`linkedRecordsFragment`), spelled for a
 * view definition, where nothing can be bound: each id an escaped literal. `rowId`
 * is the already quoted id of the row filtered, under its alias when the view
 * reads it under one.
 */
export const storedLinksDdlCondition = (value: StoredLinksValue, rowId: string): string => {
  const [sourceColumn, relatedColumn] = junctionKeyColumns(value.sourceTable, value.relatedTable)
  const link = quoteSqlIdentifier('link')
  const linked = `SELECT ${link}.${quoteSqlIdentifier(sourceColumn)} FROM ${quoteSqlIdentifier(value.linkTable)} AS ${link}`
  const negated = value.operator === 'notIn'
  const held = `${rowId} IN (${linked})`
  if (value.ids.length === 0) return negated ? `(${held})` : '(1 = 0)'
  // sql-literal: ddl -- a view definition is stored, so its configured ids cannot be bound
  const ids = value.ids.map((id) => `'${escapeSqlString(id)}'`).join(', ')
  const matching = `${linked} WHERE CAST(${link}.${quoteSqlIdentifier(relatedColumn)} AS TEXT) IN (${ids})`
  return negated ? `(${held} AND ${rowId} NOT IN (${matching}))` : `(${rowId} IN (${matching}))`
}
