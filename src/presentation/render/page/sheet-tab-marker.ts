/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name a record sheet gives its open tab in the address.
 *
 * A sheet names its open tab `tab` (`?record=<id>&tab=activity`). A page whose
 * `query` declares its own `tab` owns that word: there the sheet never writes,
 * rewrites or deletes `tab`, and names its own tab `drawerTab` instead. The
 * server knows which names the page declares, so it marks the page's main
 * region with the name (`data-sheet-tab`) and every sheet of the page reads
 * it; the browser never guesses. Every other page carries no mark and keeps
 * `tab`, so a link already shared opens on the same tab.
 */

import { PAGE_OWNS_TAB_PARAM } from '@/presentation/design/sheet-tab-param'
import type { Page } from '@/domain/models/app/pages'

/**
 * The mark of a page owning `tab`, or none, so every other page is drawn
 * without it.
 */
export const sheetTabMarker = (
  page: Pick<Page, 'query'>
): { readonly 'data-sheet-tab'?: string } =>
  page.query?.['tab'] === undefined ? {} : { 'data-sheet-tab': PAGE_OWNS_TAB_PARAM }
