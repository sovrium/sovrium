/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which rows a table's retention sweeps, and which a link of another table keeps.
 */

import { sql, type SQL } from 'drizzle-orm'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import type { App } from '@/domain/models/app'
import type {
  RetentionCutoff,
  TableRetentionPlan,
} from '@/domain/models/app/tables/retention-service'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** A row's age is past the window. */
export const isExpired = (
  dialect: Dialect,
  plan: TableRetentionPlan,
  cutoff: RetentionCutoff
): SQL => {
  const column = sql.identifier(plan.column)
  if (plan.compare === 'day') {
    return dialect.kind === 'sqlite'
      ? sql`date(${column}) < ${cutoff.day}`
      : sql`${column} < CAST(${cutoff.day} AS date)`
  }
  const instant = cutoff.instant.toISOString()
  return dialect.kind === 'sqlite'
    ? sql`julianday(${column}) < julianday(${instant})`
    : sql`${column} < CAST(${instant} AS timestamptz)`
}

/** The relationships of other tables that hold a row of `tableName` with `onDelete: restrict`. */
const restrictingLinks = (
  app: App,
  tableName: string
): readonly { readonly table: string; readonly field: string }[] =>
  (app.tables ?? []).flatMap((table) =>
    table.name === tableName
      ? []
      : table.fields.flatMap((field) =>
          field.type === 'relationship' &&
          'relatedTable' in field &&
          field.relatedTable === tableName &&
          'onDelete' in field &&
          field.onDelete === 'restrict'
            ? [{ table: table.name, field: field.name }]
            : []
        )
  )

/** A row of `tableName` another table still points at through a `restrict` link. */
export const isHeld = (app: App, tableName: string): SQL | undefined => {
  const links = restrictingLinks(app, tableName)
  if (links.length === 0) return undefined
  const self = tableIdentifier(tableName)
  return sql.join(
    links.map((link) => {
      const child = tableIdentifier(link.table)
      return sql`EXISTS (SELECT 1 FROM ${child} WHERE ${child}.${sql.identifier(link.field)} = ${self}.${sql.identifier('id')})`
    }),
    sql` OR `
  )
}
