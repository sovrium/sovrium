/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CELL_COLORS_COLUMN,
  keepsCellColors,
  parseStoredCellPaint,
  readableCellColors,
  type CellColors,
  type CellPaint,
} from '@/domain/models/app/tables/cell-colors-service'
import { unmaskedFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import type { App } from '@/domain/models/app'

/** The answer's colour blocks, the fills and the text colours `readable` admits. */
type CellColorsBlock = { readonly _cellColors?: CellColors; readonly _cellTextColors?: CellColors }

/** {@link cellColorsBlock}'s spread, from the stored paint and the reader's read check. */
const readableBlock = (
  stored: CellPaint,
  readable: (field: string) => boolean
): CellColorsBlock => {
  const fills = readableCellColors(stored.fills, readable)
  const texts = readableCellColors(stored.texts, readable)
  return {
    ...(fills === undefined ? {} : { _cellColors: fills }),
    ...(texts === undefined ? {} : { _cellTextColors: texts }),
  }
}

/**
 * The `_cellColors` (fills) and `_cellTextColors` (text) blocks a records-API
 * answer carries beside `fields`, as a spread: the colours set by hand on the
 * STORED row, each one only for a field the caller may read unmasked, so a
 * colour never says anything about a cell she cannot read. Each is absent when
 * the table keeps no colours, when no caller is named, or when none is left.
 */
export const cellColorsBlock = (input: {
  readonly app?: App | undefined
  readonly tableName: string
  readonly userRole?: string | undefined
  readonly userGroups?: readonly string[] | undefined
  readonly record: Readonly<Record<string, unknown>>
}): CellColorsBlock => {
  const { app, tableName, userRole, record } = input
  if (app === undefined || userRole === undefined || userRole === '') return {}
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined || !keepsCellColors(table)) return {}
  const declared = new Set(table.fields.map((field) => field.name))
  const caller = { role: userRole, groups: input.userGroups ?? [] }
  return readableBlock(
    parseStoredCellPaint(record[CELL_COLORS_COLUMN], declared),
    unmaskedFieldReader(app, tableName, caller)
  )
}
