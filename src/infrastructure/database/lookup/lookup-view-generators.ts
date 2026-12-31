/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { getViewFormulaLayers, buildLayeredViewSQL } from '../formula/view-formula-generators'
import { holdsOrganizationColumn } from '../sql/sql-organization-column'
import { computedOnBaseRow, distinctJoins } from './lookup-base-read'
import { buildComputedSelectClause, buildForwardLookupJoins } from './lookup-computed-columns'
import {
  getBaseTableName,
  isCountField,
  isLookupField,
  isRollupField,
  shouldUseView,
} from './lookup-field-kinds'
import { storedColumnsClause, type StoredColumns } from './lookup-stored-columns'
import { generateInsteadOfTriggers } from './lookup-view-triggers'
import {
  getBaseFields,
  getUpdateBaseFields,
  getInsertValueExpressions,
  getInsertIdExpression,
  getInsertCreatedAtColumn,
} from './lookup-view-write-columns'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

export {
  getBaseTableName,
  getPhysicalTableName,
  getViewBodyReferencedTables,
  shouldUseView,
} from './lookup-field-kinds'

/**
 * Generate CREATE VIEW statement for a table with lookup, rollup, and/or count fields
 * Replaces the base table with a VIEW that includes looked-up, aggregated, and counted columns
 * Returns empty string if table has no lookup, rollup, or count fields
 *
 * `stored` holds the columns SQLite has under each view (`readStoredColumns`):
 * one named like a field worked out here is left out of the view.
 */
export const generateLookupViewSQL = (
  table: Table,
  allTables: readonly Table[],
  dialect: DatabaseDialect,
  stored: StoredColumns = new Map()
): string => {
  const lookupFields = table.fields.filter(isLookupField)
  const rollupFields = table.fields.filter(isRollupField)
  const countFields = table.fields.filter(isCountField)

  if (lookupFields.length === 0 && rollupFields.length === 0 && countFields.length === 0) {
    return '' // No lookup, rollup, or count fields - no VIEW needed
  }

  const sanitized = sanitizeTableName(table.name)

  // Every computed column that can be is computed from the related tables'
  // BASE rows, one join per chain of links (`lookup-base-read.ts`); the rest
  // read the related views.
  const onBase = new Map(
    [...lookupFields, ...rollupFields, ...countFields].flatMap((field) => {
      const value = computedOnBaseRow(table, field, allTables, dialect)
      return value === undefined ? [] : [[field.name, value] as const]
    })
  )
  const joins = [
    ...distinctJoins([...onBase.values()]),
    buildForwardLookupJoins(lookupFields, table, allTables, onBase),
  ]
    .filter((join) => join !== '')
    .join('\n  ')

  // Computed (lookup/rollup/count) column SELECT list, over the base table.
  const computedSelectClause = buildComputedSelectClause(table, allTables, dialect, {
    storedClause: storedColumnsClause(table, stored),
    onBase: new Map([...onBase].map(([name, value]) => [name, value.expr])),
  })

  // Dialect-aware view-replacement keyword: PostgreSQL supports
  // `CREATE OR REPLACE VIEW`; SQLite has no `OR REPLACE`, so emit a plain
  // `CREATE VIEW`. On a full migration the view is already gone on both
  // engines: `reconcileViewTopology` drops every lookup view before the base
  // tables change (Postgres's OR REPLACE cannot drop or reorder a column), and
  // `createLookupViewsEffect` drops any survivor with `DROP VIEW IF EXISTS`.
  const createView = dialect === 'sqlite' ? 'CREATE VIEW' : 'CREATE OR REPLACE VIEW'

  const fromClause = `FROM ${quoteSqlIdentifier(`${sanitized}_base`)} AS base
  ${joins ? joins : ''}`

  // Formulas that reference view-only fields (rollup/lookup/count) are computed
  // HERE in the view — never as base-table columns. A formula cannot reference a
  // sibling SELECT alias on Postgres, so the lookup/rollup/count computation is
  // wrapped in a CTE and each formula is layered on top (one CTE layer per
  // formula, in dependency order so formula-over-formula chains resolve).
  const formulaLayers = getViewFormulaLayers(table.fields, dialect)

  if (formulaLayers.length === 0) {
    // No view-computed formulas — keep the historical single-SELECT shape.
    return `${createView} ${quoteSqlIdentifier(sanitized)} AS
  SELECT
    ${computedSelectClause}
  ${fromClause}`
  }

  return buildLayeredViewSQL({
    createView,
    viewName: quoteSqlIdentifier(sanitized),
    computedSelectClause,
    fromClause,
    formulaLayers,
  })
}

/**
 * Generate INSTEAD OF triggers for a VIEW to make it writable.
 * These triggers redirect INSERT/UPDATE/DELETE operations to the base table.
 *
 * `generateInsteadOfTriggers` writes them in the form of the given dialect; what
 * they carry is decided here.
 *
 * Writable column list (`getBaseFields`) already excludes computed (lookup /
 * rollup / count) and one-to-many / many-to-many relationship fields plus
 * `id` — the same exclusions apply on both dialects.
 */
export const generateLookupViewTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  if (!shouldUseView(table)) {
    return [] // No VIEW, no triggers needed
  }

  const sanitized = sanitizeTableName(table.name)
  const baseTableName = getBaseTableName(sanitized)
  const viewName = sanitized
  const baseFields = getBaseFields(table)
  // The UPDATE trigger writes a WIDER list than the INSERT trigger: it must
  // also carry the automatic `deleted_at` column so soft delete / restore
  // through the view are not silently dropped. INSERT deliberately keeps the
  // narrow list — an omitted `deleted_at` takes the base column's own NULL
  // default, so there is nothing for the insert path to carry.
  const updateBaseFields = getUpdateBaseFields(table)
  // DEFAULT-bearing columns, the automatic created_at too, are COALESCE(NEW.col, <default>).
  const createdAt = getInsertCreatedAtColumn(table, dialect)
  // The organisation is written once, at creation: the UPDATE trigger never names it.
  const organization = holdsOrganizationColumn(table) ? [ORGANIZATION_COLUMN] : []
  const insertValues = [
    ...getInsertValueExpressions(table, dialect),
    ...createdAt.values,
    ...organization.map((column) => `NEW.${column}`),
  ]

  // The INSERT trigger PRESERVES an explicitly-provided `id` (kept out of
  // getBaseFields — the UPDATE/DELETE triggers must never rewrite it — so it is
  // prepended only here). See getInsertIdExpression for the per-dialect,
  // per-primary-key-type semantics.
  const insertFields = ['id', ...baseFields, ...createdAt.fields, ...organization]
  const insertFieldValues = [getInsertIdExpression(table, baseTableName, dialect), ...insertValues]

  return generateInsteadOfTriggers(
    {
      viewName,
      baseTableName,
      insertFields,
      insertValues: insertFieldValues,
      updateFields: updateBaseFields,
    },
    dialect
  )
}
