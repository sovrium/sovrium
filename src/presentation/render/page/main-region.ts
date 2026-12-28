/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isEngineOrganizationPage } from '@/domain/models/app/pages/engine-built-page-service'
import type { Page } from '@/domain/models/app/pages'

/**
 * The id of a page's main region: the skip link's target, and the region a
 * client-side navigation swaps. `PageMain` draws it on its own `<main>`, unless
 * the page declares a `main` container carrying it, which is then the region.
 */
export const MAIN_REGION_ID = 'main-content'

/**
 * The element a page's main region is drawn on, by `PageMain` and by a page's
 * own `main` container alike. Text a record holds can be given the region's
 * id, never its element.
 */
export const MAIN_REGION_TAG = 'main'

/**
 * Whether the page loads only as a whole document: it declares `scripts`,
 * `presence` or a layout sidebar, which render or run outside its main region,
 * or it is a page to choose or open an organisation, which nothing of the app
 * surrounds.
 * The one rule both the server (which then never answers it as a partial,
 * `presentation/api/pages/page-partial.ts`) and the region's marker (which
 * tells in-page navigation never to keep it) read.
 */
export const loadsInFull = (page: Page): boolean =>
  page.scripts !== undefined ||
  page.presence === true ||
  page.layout?.sidebar !== undefined ||
  isEngineOrganizationPage(page)
