/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Data menu of a writer's grid, drawn: the `Data` button ending the
 * Formula bar row, its menu (the header menu's component and keys: Enter,
 * Space, the Down arrow, the menu key and Shift+F10 open it), and the dialog
 * of the clean-up tool chosen, loaded lazily the first time one is
 * (`use-sheet-data-tools.ts` holds what they do).
 */

import { lazy, Suspense, useContext, type KeyboardEvent, type ReactElement } from 'react'
import { SHEET_TOOL_BUTTON } from '@/presentation/design/spreadsheet-default-classes'
import { SheetDrawnClasses } from './sheet-classes'
import { SheetHeaderMenu } from './sheet-header-menu'
import { readCell, readRange, type SheetDataTools } from './use-sheet-data-tools'
import type { SheetWords } from './sheet-words'

const CleanUpDialog = lazy(() => import('./sheet-clean-up-dialog'))

/** The keys that open a menu besides Enter and Space, which press the button. */
const opensMenu = (event: KeyboardEvent<HTMLElement>): boolean =>
  event.key === 'ArrowDown' ||
  event.key === 'ContextMenu' ||
  (event.key === 'F10' && event.shiftKey)

/** The Data button: it opens the menu, and says whether it is open. */
export function SheetDataButton({
  tools,
  words,
}: {
  readonly tools: SheetDataTools
  readonly words: SheetWords
}): ReactElement {
  const open = tools.menu !== undefined
  return (
    <button
      ref={tools.buttonRef}
      type="button"
      data-slot="spreadsheet-data-menu"
      aria-haspopup="menu"
      aria-expanded={open}
      className={useContext(SheetDrawnClasses)?.['button'] ?? SHEET_TOOL_BUTTON}
      onClick={open ? tools.closeMenu : tools.openMenu}
      onKeyDown={(event) => {
        if (!opensMenu(event)) return
        event.preventDefault()
        tools.openMenu()
      }}
    >
      {words('spreadsheet.data')}
    </button>
  )
}

/** The Data menu while it is open, or the dialog of the tool chosen from it. */
export function SheetDataOverlay({
  tools,
  strings,
}: {
  readonly tools: SheetDataTools
  readonly strings: Readonly<Record<string, string>> | undefined
}): ReactElement | null {
  if (tools.menu !== undefined) {
    return (
      <SheetHeaderMenu
        menu={tools.menu}
        onClose={tools.closeMenu}
        trigger={tools.buttonRef}
      />
    )
  }
  if (tools.dialog === undefined) return null
  return (
    <Suspense fallback={null}>
      <CleanUpDialog
        {...tools.dialog}
        strings={strings}
        readRange={readRange}
        readCell={readCell}
        replacesOf={tools.replacesOf}
        onSend={tools.send}
        onClose={tools.closeDialog}
      />
    </Suspense>
  )
}
