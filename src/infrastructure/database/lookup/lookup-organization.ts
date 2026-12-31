/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { holdsOrganizationColumn } from '../sql/sql-organization-column'
import type { Table } from '@/domain/models/app/tables'

/** A row a computed column reads: the table it is of, by name, and its alias. */
interface ReadRow {
  readonly table: string
  readonly alias: string
}

const holds = (tables: readonly Table[] | undefined, name: string): boolean => {
  const table = tables?.find(
    (candidate) => sanitizeTableName(candidate.name) === sanitizeTableName(name)
  )
  return table !== undefined && holdsOrganizationColumn(table)
}

/**
 * The condition that a linked row is of its own row's organisation, as entries
 * of a `WHERE` list: none when either table keeps none. A link written before
 * the app separated its customers may point at another one's record; what is
 * computed through it then reads as if it linked nothing. Two records nobody has
 * said the organisation of yet still count as one another's.
 */
export const ofSameOrganization = (
  tables: readonly Table[] | undefined,
  linked: ReadRow,
  own: ReadRow
): readonly string[] =>
  holds(tables, linked.table) && holds(tables, own.table)
    ? [
        `${linked.alias}.${ORGANIZATION_COLUMN} IS NOT DISTINCT FROM ${own.alias}.${ORGANIZATION_COLUMN}`,
      ]
    : []
