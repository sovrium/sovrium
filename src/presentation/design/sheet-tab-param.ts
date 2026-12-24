/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name a record sheet gives its open tab in the address on a page whose
 * `query` declares `tab` itself. The server marks such a page with it
 * (`render/page/sheet-tab-marker.ts`) and the sheet reads the mark back
 * (`islands/overlays/record-drawer-address.ts`): one constant, so the two
 * cannot drift apart. Every other page keeps `tab`.
 */
export const PAGE_OWNS_TAB_PARAM = 'drawerTab'
