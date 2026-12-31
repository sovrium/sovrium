/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  generateOrganizationColumn,
  holdsOrganizationColumn,
  ORGANIZATION_SNAPSHOT_KEY,
} from '../sql/sql-organization-column'
import { findPreviousTable } from './table-definition-drift'
import type { Table } from '@/domain/models/app/tables'

/** `columns` without the organisation's, on a table keeping it: no field declares it, so it reads as a column to drop. */
export const withoutOrganizationColumn = (
  table: Table,
  columns: readonly string[]
): readonly string[] =>
  holdsOrganizationColumn(table)
    ? columns.filter((column) => column !== ORGANIZATION_COLUMN)
    : columns

/** The organisation's column, on a table whose records stop belonging to organisations. */
export const organizationColumnLeft = (
  table: Table,
  previous: object | undefined
): readonly string[] =>
  previous !== undefined && ORGANIZATION_SNAPSHOT_KEY in previous && !holdsOrganizationColumn(table)
    ? [ORGANIZATION_COLUMN]
    : []

/**
 * The column of an existing table whose records start belonging to
 * organisations. A column of that name the app itself declared until now holds
 * something else, and reading its values as organisations would hand records to
 * whoever they happen to name, so the start is refused until it is out of the way.
 */
export const organizationColumnStatements = (params: {
  readonly table: Table
  readonly existingColumns: { readonly has: (column: string) => boolean }
  readonly physicalTableName: string
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
}): readonly string[] => {
  const { table, existingColumns, physicalTableName, previousSchema } = params
  if (!existingColumns.has(ORGANIZATION_COLUMN)) {
    return generateOrganizationColumn(table).map(
      (definition) => `ALTER TABLE ${physicalTableName} ADD COLUMN ${definition}`
    )
  }
  const previous = findPreviousTable(table.name, previousSchema)
  if (holdsOrganizationColumn(table) && previous && !(ORGANIZATION_SNAPSHOT_KEY in previous)) {
    throw new Error(
      `Table '${table.name}' already has a column '${ORGANIZATION_COLUMN}', the name the engine keeps each record's organisation under. Rename or remove that field first and start the app once, then declare auth.organizations.`
    )
  }
  return []
}
