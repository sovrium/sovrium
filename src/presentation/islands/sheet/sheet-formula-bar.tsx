/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Above the grid: the Name box, the selected place's address (type another
 * address and press Enter to go there), and the Formula bar, the selected
 * cell's content: a formula as typed, otherwise the value. A writer edits the
 * cell there (Enter saves, Escape puts it back); a reader sees it read-only.
 * The browser checks the spelling of text typed there, never of a formula,
 * while the document's spelling suggestions are on.
 */

import { type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { SHEET_FORMULA_BAR, SHEET_NAME_BOX } from './sheet-classes'
import type { SheetWords } from './sheet-words'

export interface FormulaBarProps {
  readonly words: SheetWords
  /** The selected place: a cell's address, a column's letters or a row's number. */
  readonly address: string
  readonly content: string
  readonly writable: boolean
  /** Whether the browser's spell checker marks what is typed (never in a formula). */
  readonly spellcheck: boolean
  /** What ends the row, after the Formula bar: a writer's Data button. */
  readonly children?: ReactNode
  readonly onGo: (address: string) => void
  readonly onChange: (text: string) => void
  readonly onCommit: () => void
  readonly onCancel: () => void
}

export function SheetFormulaBar(props: FormulaBarProps): ReactElement {
  const { words, address, content, writable } = props

  const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      props.onGo(event.currentTarget.value.trim().toUpperCase())
    } else if (event.key === 'Escape') {
      event.preventDefault()
      props.onGo(address)
    }
  }

  const onBarKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!writable) return
    if (event.key === 'Enter') {
      event.preventDefault()
      props.onCommit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      props.onCancel()
    }
  }

  return (
    <div
      data-slot="spreadsheet-formula-bar"
      className="flex flex-wrap items-center gap-2"
    >
      <input
        key={address}
        aria-label={words('spreadsheet.nameBox')}
        defaultValue={address}
        spellCheck={false}
        className={SHEET_NAME_BOX}
        onKeyDown={onNameKeyDown}
      />
      <input
        aria-label={words('spreadsheet.formulaBar')}
        dir="auto"
        value={content}
        readOnly={!writable}
        spellCheck={props.spellcheck}
        className={SHEET_FORMULA_BAR}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={onBarKeyDown}
      />
      {props.children}
    </div>
  )
}
