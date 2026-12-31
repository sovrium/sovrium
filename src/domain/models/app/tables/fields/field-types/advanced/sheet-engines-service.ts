/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engines the server passes to every sheet batch: find and replace, and
 * the layout. The spreadsheet editor never imports this module: it loads both
 * engines in its own engine chunk. Pure, no I/O.
 */

import { SHEET_FIND_ENGINE } from './sheet-find-service'
import { SHEET_LAYOUT_ENGINE } from './sheet-layout-engine-service'
import type { SheetEngines } from './sheet-working-copy-service'

/** Both engines, as the server passes them to every batch. */
export const SHEET_ENGINES: SheetEngines = { find: SHEET_FIND_ENGINE, layout: SHEET_LAYOUT_ENGINE }
