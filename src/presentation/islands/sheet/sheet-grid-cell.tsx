/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A cell of the grid: its value as React text, never markup, in its own
 * direction, a number right-aligned in figures of one width; while it is
 * edited it holds a plain textbox, in the text's direction too.
 */

import type { CSSProperties, KeyboardEvent, MouseEvent, ReactElement } from 'react'

const CELL =
  'absolute top-0 truncate border-r border-b px-2 leading-8 outline-none aria-selected:ring-2 aria-selected:ring-primary aria-selected:ring-inset'
const CELL_NUMBER = `${CELL} text-right tabular-nums`

const EDITOR =
  'absolute inset-0 h-full w-full border-0 bg-background px-2 text-sm outline-none ring-2 ring-primary ring-inset'

/** The textbox a cell holds while it is edited: it takes the focus, caret at the end. */
function CellEditor({ label, text, spellcheck, onChange, onKeyDown }: CellEditing): ReactElement {
  return (
    <input
      ref={(input) => {
        if (input === null || document.activeElement === input) return
        input.focus()
        input.setSelectionRange(input.value.length, input.value.length)
      }}
      aria-label={label}
      dir="auto"
      spellCheck={spellcheck}
      className={EDITOR}
      value={text}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
    />
  )
}

/** A cell being edited: its textbox's label, text and keys. */
export interface CellEditing {
  readonly label: string
  readonly text: string
  /** Whether the browser's spell checker marks what is typed (never in a formula). */
  readonly spellcheck: boolean
  readonly onChange: (text: string) => void
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

/** Why a formula cell holds an error value: the code the server stored, and its sentence. */
export interface CellError {
  readonly code: string
  readonly description: string | undefined
}

/** Where a cell is drawn: its box, frozen (in place while the grid scrolls) or not, and the lines it spans. */
export interface CellBox {
  readonly left: number
  readonly width: number
  readonly height: number
  readonly frozen: boolean
  readonly span?: { readonly rows: number; readonly columns: number } | undefined
}

/** The cell's style: absolute in its row, or held in place at its offset while frozen. */
const boxStyle = (box: CellBox): CSSProperties =>
  box.frozen
    ? { position: 'sticky', left: box.left, width: box.width, height: box.height, flexShrink: 0 }
    : { left: box.left, width: box.width, height: box.height }

/** A cell's classes: a number's alignment, a frozen or merged cell's own background, a match's mark. */
const cellClassOf = (numeric: boolean, box: CellBox, match: boolean): string =>
  [
    numeric ? CELL_NUMBER : CELL,
    box.frozen ? 'z-[5] bg-background' : '',
    box.span === undefined ? '' : 'z-[4] bg-background',
    match ? 'bg-accent text-accent-foreground' : '',
  ]
    .filter((part) => part !== '')
    .join(' ')

/** The rows and columns a merged cell spans, for assistive technology. */
const spanAttributesOf = (span: CellBox['span']) =>
  span === undefined ? {} : { 'aria-colspan': span.columns, 'aria-rowspan': span.rows }

/** An error value's code and the sentence saying why. */
const errorAttributesOf = (error: CellError | undefined) =>
  error === undefined ? {} : { 'data-error': error.code, 'aria-description': error.description }

export function GridCell({
  address,
  column,
  text,
  numeric,
  error,
  active,
  selected,
  match,
  box,
  editing,
  onPress,
  onEnter,
  onOpen,
}: {
  readonly address: string
  readonly column: number
  readonly text: string
  /** A number: right-aligned, in figures of one width. */
  readonly numeric: boolean
  /** The error value's reason, for a formula cell holding one. */
  readonly error: CellError | undefined
  /** The active cell, which holds the keyboard. */
  readonly active: boolean
  /** Inside the range selected. */
  readonly selected: boolean
  /** A match of the find bar. */
  readonly match: boolean
  readonly box: CellBox
  readonly editing: CellEditing | undefined
  readonly onPress: (event: MouseEvent<HTMLDivElement>) => void
  readonly onEnter: (event: MouseEvent<HTMLDivElement>) => void
  readonly onOpen: (() => void) | undefined
}): ReactElement {
  return (
    <div
      role="gridcell"
      aria-colindex={column + 1}
      aria-selected={selected}
      {...spanAttributesOf(box.span)}
      data-address={address}
      {...errorAttributesOf(error)}
      data-match={match ? '' : undefined}
      tabIndex={active && editing === undefined ? 0 : -1}
      className={cellClassOf(numeric, box, match)}
      style={boxStyle(box)}
      onMouseDown={onPress}
      onMouseEnter={onEnter}
      onDoubleClick={onOpen}
    >
      {editing === undefined ? <span dir="auto">{text}</span> : <CellEditor {...editing} />}
    </div>
  )
}
