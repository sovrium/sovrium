/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The buttons ending the Formula bar row before the Data button: Find, for
 * every reader, and a writer's Format; and what they open. The Format menu is
 * the header menu's component; the find bar with the find and replace
 * dialog, and the merge and resize dialogs, are two lazy chunks, loaded the
 * first time one is opened. Each chunk receives what it shows and does as
 * props (`use-sheet-find.ts`, `use-sheet-format.ts`).
 */

import { lazy, Suspense, type ReactElement } from 'react'
import { SheetHeaderMenu } from './sheet-header-menu'
import type { SheetWords } from './sheet-words'
import type { SheetFindOpen } from './use-sheet-find'
import type { SheetFormat } from './use-sheet-format'

const FindReplace = lazy(() => import('./sheet-find-replace'))
const FormatDialog = lazy(() => import('./sheet-format-dialog'))

/** base-nova `Button`, `ghost` at `sm`, drawn 32 px tall to match the Formula bar. */
const TOOL_BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-[min(var(--radius-md),12px)] border border-transparent px-2.5 text-[0.8rem] font-medium whitespace-nowrap outline-none select-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50'

/** Find, for every reader; Format, for a writer. */
export function SheetToolButtons({
  find,
  format,
  writable,
  words,
}: {
  readonly find: SheetFindOpen
  readonly format: SheetFormat
  readonly writable: boolean
  readonly words: SheetWords
}): ReactElement {
  const open = format.menu !== undefined
  return (
    <>
      <button
        type="button"
        data-slot="spreadsheet-find"
        className={TOOL_BUTTON}
        onClick={find.openFind}
      >
        {words('spreadsheet.find')}
      </button>
      {writable && (
        <button
          ref={format.buttonRef}
          type="button"
          data-slot="spreadsheet-format-menu"
          aria-haspopup="menu"
          aria-expanded={open}
          className={TOOL_BUTTON}
          onClick={open ? format.closeMenu : format.openMenu}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            format.openMenu()
          }}
        >
          {words('spreadsheet.format')}
        </button>
      )}
    </>
  )
}

/** The Format menu while it is open, and the lazy find bar and dialogs while one is. */
export function SheetToolOverlays({
  find,
  format,
  strings,
  prefill,
}: {
  readonly find: SheetFindOpen
  readonly format: SheetFormat
  readonly strings: Readonly<Record<string, string>> | undefined
  /** The range the find and replace dialog proposes: the selection's. */
  readonly prefill: string
}): ReactElement {
  return (
    <>
      {format.menu !== undefined && (
        <SheetHeaderMenu
          menu={format.menu}
          onClose={format.closeMenu}
          trigger={format.buttonRef}
        />
      )}
      <Suspense fallback={null}>
        {find.open && (
          <FindReplace
            find={find}
            strings={strings}
            prefill={prefill}
          />
        )}
        {format.dialog !== undefined && (
          <FormatDialog
            dialog={format.dialog}
            strings={strings}
            onMerge={format.confirmMerge}
            onResize={format.resize}
            onClose={format.closeDialog}
          />
        )}
      </Suspense>
    </>
  )
}
