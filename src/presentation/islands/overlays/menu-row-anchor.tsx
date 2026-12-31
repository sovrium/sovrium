/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { MenuItem } from './menu-item-types'
import type { ReactElement } from 'react'

/**
 * The anchor a `navigate` row is drawn as, in a menu or a sub-menu
 * (`menu-entries.tsx`, `menu-rows.tsx`), or `undefined` for a row of another
 * action: an outside (`http(s)`) address, or a row that asks for it, opens a
 * new tab.
 */
export const navigateRowAnchor = (item: MenuItem): ReactElement | undefined => {
  if (item.action?.type !== 'navigate') return undefined
  const path = item.action.path ?? '#'
  return /^https?:\/\//i.test(path) || item.action.openInNewTab === true ? (
    <a
      href={path}
      target="_blank"
      rel="noopener noreferrer"
      aria-describedby="sovrium-new-tab-notice"
    />
  ) : (
    <a href={path} />
  )
}
