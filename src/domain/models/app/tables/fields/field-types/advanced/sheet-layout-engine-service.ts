/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The layout engine a sheet batch is given (`SheetLayoutEngine`): the
 * fourteen layout operations, the covered-cell check with its sweep, and the
 * carry and check of the structural operations. The server passes it with the
 * find engine (`sheet-engines-service.ts`); the spreadsheet editor loads it in
 * its engine chunk. Pure, no I/O.
 */

import {
  checkedLayout,
  deleteLinesLayout,
  insertLinesLayout,
  movedLinesRefusal,
  moveLinesLayout,
  shiftedCellsLayout,
} from './sheet-layout-carry-service'
import { applyLayout, coveredCellRefusal } from './sheet-layout-service'
import type { SheetLayoutEngine } from './sheet-working-copy-service'

/** The layout operations, the covered-cell check, and the structural carry and check. */
export const SHEET_LAYOUT_ENGINE: SheetLayoutEngine = {
  applyLayout,
  coveredCellRefusal,
  insertLinesLayout,
  deleteLinesLayout,
  movedLinesRefusal,
  moveLinesLayout,
  shiftedCellsLayout,
  checkedLayout,
}
