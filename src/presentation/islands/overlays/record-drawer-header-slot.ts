/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext, useContext } from 'react'
import { computeDialogCloseClasses } from '@/presentation/design/dialog-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'

/**
 * The square ghost icon button every control on a record sheet's header row
 * is drawn as — Previous, Next, More actions and Close: shadcn's close button,
 * in the row's flow rather than over the sheet's corner.
 */
export const SHEET_ICON_CONTROL_CLASS = resolveClasses(
  computeDialogCloseClasses(),
  undefined,
  'static'
)

/**
 * The element of a record sheet's header that holds the record's own actions
 * (More actions), between Previous and Next and Close. The header draws it and
 * the body fills it: the menu needs the loaded record, which only the body
 * holds, while its button belongs on the header's one row of controls.
 * `null` until the header has mounted, and on a surface with no such header.
 */
export const HeaderActionsSlot = createContext<HTMLElement | null>(null)

/** The header's actions element, once it has mounted. */
export const useHeaderActionsSlot = (): HTMLElement | null => useContext(HeaderActionsSlot)
