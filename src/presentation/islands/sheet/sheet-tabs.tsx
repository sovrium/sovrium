/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sheets as tabs, on shadcn's tabs anatomy: a `tablist` named Sheets, one
 * `tab` per sheet in the document's order. Left and Right move between tabs,
 * Enter or Space shows one. A writer also gets the Add sheet button, and
 * renames a sheet by double-clicking its tab, or pressing F2 on it, in a
 * textbox named Sheet name (Enter or leaving it saves, Escape cancels); Enter
 * and Escape give the keyboard back to the tab.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { SHEET_ICON_BUTTON, SHEET_RENAME_BOX } from './sheet-classes'
import type { Sheet } from './sheet-edits'
import type { SheetWords } from './sheet-words'

const TAB =
  'inline-flex h-7 max-w-40 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm'

/** lucide `plus`. */
const PLUS = (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </svg>
)

export interface SheetTabsProps {
  readonly words: SheetWords
  readonly sheets: readonly Sheet[]
  readonly active: string
  readonly writable: boolean
  readonly renaming: string | undefined
  /** The panel the tabs show, and the prefix of the tabs' own ids. */
  readonly panelId: string
  readonly onShow: (id: string) => void
  readonly onRename: (id: string | undefined) => void
  readonly onRenamed: (id: string, name: string) => void
  readonly onAdd: () => void
  /** The status line's words: `Saving…`, `Saved.` or nothing. */
  readonly status: string
}

/** The textbox a tab becomes while its sheet is renamed. */
function RenameBox({
  sheet,
  words,
  onDone,
}: {
  readonly sheet: Sheet
  readonly words: SheetWords
  /** `byKey` is true when Enter or Escape closed the box, false when the focus left it. */
  readonly onDone: (name: string | undefined, byKey: boolean) => void
}): ReactElement {
  const done = useRef(false)
  const finish = (name: string | undefined, byKey: boolean) => {
    if (done.current) return
    done.current = true
    const changed = name !== undefined && name.trim() !== '' && name !== sheet.name
    onDone(changed ? name : undefined, byKey)
  }
  return (
    <input
      // The reader asked to rename this tab: the textbox takes the keyboard.
      autoFocus
      aria-label={words('spreadsheet.sheetName')}
      defaultValue={sheet.name}
      className={SHEET_RENAME_BOX}
      onBlur={(event) => finish(event.currentTarget.value, false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(event.currentTarget.value, true)
        if (event.key === 'Escape') finish(undefined, true)
      }}
    />
  )
}

/** Left and Right move to the next tab, and show it; a writer's F2 renames the tab. */
function onTabKey(props: SheetTabsProps, event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const { sheets } = props
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (step !== 0) {
    event.preventDefault()
    const next = sheets[(index + step + sheets.length) % sheets.length]
    if (next === undefined) return
    props.onShow(next.id)
    document.getElementById(`${props.panelId}-tab-${next.id}`)?.focus()
  } else if (event.key === 'F2' && props.writable) {
    event.preventDefault()
    props.onRename(sheets[index]?.id)
  }
}

/** One sheet's tab, or the textbox renaming it. */
function SheetTab({
  props,
  sheet,
  index,
  returnFocus,
}: {
  readonly props: SheetTabsProps
  readonly sheet: Sheet
  readonly index: number
  /** Asks for the keyboard to go back to this tab once it is drawn again. */
  readonly returnFocus: (id: string) => void
}): ReactElement {
  const { active, writable, panelId } = props
  if (sheet.id === props.renaming) {
    return (
      <RenameBox
        sheet={sheet}
        words={props.words}
        onDone={(name, byKey) => {
          props.onRename(undefined)
          if (name !== undefined) props.onRenamed(sheet.id, name)
          if (byKey) returnFocus(sheet.id)
        }}
      />
    )
  }
  return (
    <button
      type="button"
      role="tab"
      id={`${panelId}-tab-${sheet.id}`}
      aria-controls={panelId}
      aria-selected={sheet.id === active}
      tabIndex={sheet.id === active ? 0 : -1}
      data-sheet={sheet.id}
      dir="auto"
      title={sheet.name}
      className={TAB}
      onClick={() => props.onShow(sheet.id)}
      onDoubleClick={writable ? () => props.onRename(sheet.id) : undefined}
      onKeyDown={(event) => onTabKey(props, event, index)}
    >
      <span className="truncate">{sheet.name}</span>
    </button>
  )
}

/**
 * The tab a rename closed by Enter or Escape gives the keyboard back to, once
 * that tab is drawn again: in an effect, never on a timer. A rename the focus
 * left by itself (a click elsewhere) leaves the focus where the reader put it.
 */
function useFocusReturn(panelId: string, renaming: string | undefined) {
  const [returnTo, setReturnTo] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (returnTo === undefined || renaming !== undefined) return
    document.getElementById(`${panelId}-tab-${returnTo}`)?.focus()
    setReturnTo(undefined)
  }, [panelId, renaming, returnTo])
  return setReturnTo
}

export function SheetTabs(props: SheetTabsProps): ReactElement {
  const { words, sheets, writable } = props
  const returnFocus = useFocusReturn(props.panelId, props.renaming)
  return (
    <div
      data-slot="spreadsheet-tabs"
      className="flex flex-wrap items-center gap-2"
    >
      <div
        role="tablist"
        aria-label={words('spreadsheet.sheets')}
        className="bg-muted inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg p-1"
      >
        {sheets.map((sheet, index) => (
          <SheetTab
            key={sheet.id}
            props={props}
            sheet={sheet}
            index={index}
            returnFocus={returnFocus}
          />
        ))}
      </div>
      {writable && (
        <button
          type="button"
          data-slot="button"
          data-size="icon-sm"
          aria-label={words('spreadsheet.addSheet')}
          title={words('spreadsheet.addSheet')}
          className={SHEET_ICON_BUTTON}
          onClick={props.onAdd}
        >
          {PLUS}
        </button>
      )}
      {writable ? (
        <p
          role="status"
          data-slot="spreadsheet-save-status"
          className="text-muted-foreground ml-auto min-w-0 text-sm"
        >
          {props.status}
        </p>
      ) : (
        <p
          data-slot="spreadsheet-read-only"
          className="text-muted-foreground ml-auto min-w-0 text-sm"
        >
          {words('spreadsheet.readOnly')}
        </p>
      )}
    </div>
  )
}
