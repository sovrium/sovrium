/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine's own columns on an app table that are no field: the hand
 * colours (`_cell_colors`, read back as `_cellColors` by the reads that judge
 * their reader) and the sheet summaries (`_sheet_summaries`, read by a list in
 * place of each sheet document). No reader reads them as fields, and no audit
 * entry, export or change notice carries them. Pure.
 */

import { belongsToOrganizations, ORGANIZATION_COLUMN } from '../auth/organizations-service'
import { CELL_COLORS_COLUMN } from './cell-colors-service'
import { SHEET_SUMMARIES_COLUMN } from './fields/field-types/advanced/sheet-document-service'

const HIDDEN_ENGINE_COLUMNS: ReadonlySet<string> = new Set([
  CELL_COLORS_COLUMN,
  SHEET_SUMMARIES_COLUMN,
])

/** Whether a column is one of the engine's own that is no field. */
export const isHiddenEngineColumn = (name: string): boolean => HIDDEN_ENGINE_COLUMNS.has(name)

/**
 * Whether column `name` of `table` is one of the engine's own that is no field:
 * those above, and the organisation of a customer table's record. An app
 * serving no organisation may give a field that name, so the app decides.
 */
export const isHiddenColumnOf = (
  app: Parameters<typeof belongsToOrganizations>[0],
  table: string,
  name: string
): boolean =>
  isHiddenEngineColumn(name) || (name === ORGANIZATION_COLUMN && belongsToOrganizations(app, table))

/**
 * `row` without the engine's hidden columns: the shape of a stored row in
 * every payload that is not a table read (an audit entry, an export, a change
 * notice), where such a column would otherwise travel as if it were a field.
 */
export const withoutHiddenEngineColumns = (
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.keys(row).some(isHiddenEngineColumn)
    ? Object.fromEntries(Object.entries(row).filter(([name]) => !isHiddenEngineColumn(name)))
    : row

/**
 * A stored row without the organisation of a customer table's record, which is
 * no field: whoever reads every organisation's gets it under its own name
 * (`organizationShownOn`). The row itself for any other table.
 */
export const withoutOrganization = (
  row: Readonly<Record<string, unknown>>,
  of:
    | {
        readonly app?: Parameters<typeof belongsToOrganizations>[0] | undefined
        readonly tableName?: string | undefined
      }
    | undefined
): Readonly<Record<string, unknown>> => {
  if (!(ORGANIZATION_COLUMN in row) || of?.app === undefined || of.tableName === undefined)
    return row
  if (!belongsToOrganizations(of.app, of.tableName)) return row
  const { [ORGANIZATION_COLUMN]: _organization, ...rest } = row
  return rest
}
