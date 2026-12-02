/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The spreadsheet editor's engine chunk: the layout engine (the fourteen
 * layout operations, the covered-cell check and the structural carry) and
 * the find kit (the matcher, the find services and the replace). It is the
 * one lazy chunk of the sheet island that imports domain code; the island
 * loads it when a writer may lay out a sheet, when find opens, and when a
 * batch needs it (`loadSheetEngine` in `sheet-edits.ts`).
 */

import {
  addressOf,
  rectangleOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { SHEET_FIND_KIT } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-find-service'
import { SHEET_LAYOUT_ENGINE } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-engine-service'

/** The engines the island's batches are given once this chunk has loaded. */
export const SHEET_ENGINE = {
  layout: SHEET_LAYOUT_ENGINE,
  // The find chunk reads a range and names a cell with these, so it imports no domain code itself.
  find: { ...SHEET_FIND_KIT, addressOf, rectangleOf },
}
