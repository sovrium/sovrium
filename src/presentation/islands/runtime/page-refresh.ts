/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { askNavigation, loadPageAgain } from './follow-address'

/**
 * Ask for this page to be drawn again IN PLACE: the
 * page's navigation reads the page again and swaps its main region, its shell
 * regions and its title, keeping the scroll position and the focus, and
 * waiting while a region holds what someone is typing
 * (`navigation/spa-nav-refresh.ts`).
 *
 * Asked by event, never imported: the navigation lives in the page's client
 * runtime, and a module both runtimes imported would be a second copy of it.
 *
 * `reload: true` asks it and, when no navigation runs on the page (a page
 * whose navigation is off, the operator console), loads the document again,
 * as before. A write the page's own record shows asks it quietly
 * (`apply-write-refresh.ts`): without a navigation, the page stays as it is.
 */

/** `reload: true`: the page drawn again in place, else its document loaded again. */
export function reloadPage(): void {
  if (!askNavigation({ quiet: false })) loadPageAgain()
}
