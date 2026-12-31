/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The grid's cells and headers, on shadcn's table anatomy: a header in the
 * muted tone, a cell on the background, the selected one ringed. Each takes the
 * keyboard only when selected (one tab stop for the whole grid). A cell's value
 * is React text, never markup; while it is edited it holds a plain textbox.
 */

import type { CSSProperties, MouseEvent, ReactElement, ReactNode } from 'react'

const HEADER =
  'top-0 flex h-8 items-center justify-center border-r border-b bg-muted text-xs font-medium text-muted-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:bg-accent aria-selected:text-accent-foreground'
const ROW_HEADER =
  'sticky z-10 flex w-12 shrink-0 items-center justify-center border-r border-b bg-muted text-xs font-medium text-muted-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:bg-accent aria-selected:text-accent-foreground'

/** What a header does: be selected, and open its menu (a writer's only), said open while it is. */
export interface HeaderHandlers {
  readonly onSelect: (event: MouseEvent<HTMLElement>) => void
  readonly onMenu: ((element: HTMLElement) => void) | undefined
  readonly expanded: boolean
}

/** The button a header holds, which takes the keyboard when the header is selected. */
const HEADER_BUTTON =
  'flex size-full items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'

/** A writer's header button: it opens the header's menu, and says whether it is open. */
function HeaderButton({
  selected,
  handlers,
  axis,
  index,
  label,
}: {
  readonly selected: boolean
  readonly handlers: HeaderHandlers
  readonly axis: 'column' | 'row'
  readonly index: number
  readonly label: string
}): ReactElement {
  return (
    <button
      type="button"
      data-column-header={axis === 'column' ? index : undefined}
      data-row-header={axis === 'row' ? index : undefined}
      tabIndex={selected ? 0 : -1}
      aria-haspopup="menu"
      aria-expanded={handlers.expanded}
      className={HEADER_BUTTON}
    >
      {label}
    </button>
  )
}

/**
 * What a header holds: a writer's button opening its menu, or, for a reader
 * who may not write, the label itself, the header taking the keyboard.
 */
function HeaderContent(props: {
  readonly selected: boolean
  readonly handlers: HeaderHandlers
  readonly axis: 'column' | 'row'
  readonly index: number
  readonly label: string
}): ReactElement | string {
  return props.handlers.onMenu === undefined ? props.label : <HeaderButton {...props} />
}

/** The keyboard and the marker a reader's header carries itself (a writer's button carries them). */
const plainHeaderOf = (
  handlers: HeaderHandlers,
  axis: 'column' | 'row',
  index: number,
  selected: boolean
) =>
  handlers.onMenu === undefined
    ? {
        tabIndex: selected ? 0 : -1,
        ...(axis === 'column' ? { 'data-column-header': index } : { 'data-row-header': index }),
      }
    : {}

/** A right-click on a header opens its menu under it, in place of the browser's. */
const menuAt = (onMenu: HeaderHandlers['onMenu']) =>
  onMenu === undefined
    ? undefined
    : (event: MouseEvent<HTMLElement>) => {
        event.preventDefault()
        onMenu(event.currentTarget)
      }

/** A column header's box: its left edge and width, frozen in place while the grid scrolls or not. */
export interface HeaderBox {
  readonly left: number
  readonly width: number
  readonly frozen: boolean
}

const headerStyle = (box: HeaderBox): CSSProperties =>
  box.frozen
    ? { position: 'sticky', left: box.left, width: box.width, flexShrink: 0, zIndex: 25 }
    : { position: 'absolute', left: box.left, width: box.width }

export function ColumnHeader({
  letters,
  index,
  selected,
  box,
  handlers,
  children,
}: {
  readonly letters: string
  readonly index: number
  readonly selected: boolean
  readonly box: HeaderBox
  readonly handlers: HeaderHandlers
  /** What sits on the header's edge: a writer's button showing hidden columns. */
  readonly children?: ReactNode
}): ReactElement {
  return (
    <div
      role="columnheader"
      aria-colindex={index + 1}
      aria-selected={selected}
      {...plainHeaderOf(handlers, 'column', index, selected)}
      className={HEADER}
      style={headerStyle(box)}
      onMouseDown={handlers.onSelect}
      onContextMenu={menuAt(handlers.onMenu)}
    >
      <HeaderContent
        {...{ selected, handlers }}
        axis="column"
        index={index}
        label={letters}
      />
      {children}
    </div>
  )
}

const rowHeaderStyle = (left: number, height: number): CSSProperties => ({ left, height })

export function RowHeader({
  row,
  selected,
  handlers,
  left,
  height,
  children,
}: {
  readonly row: number
  readonly selected: boolean
  readonly handlers: HeaderHandlers
  /** Where the header stays at the left: after the group gutter. */
  readonly left: number
  readonly height: number
  /** What sits on the header's edge: a writer's button showing hidden rows. */
  readonly children?: ReactNode
}): ReactElement {
  return (
    <div
      role="rowheader"
      aria-colindex={1}
      aria-selected={selected}
      {...plainHeaderOf(handlers, 'row', row, selected)}
      className={ROW_HEADER}
      style={rowHeaderStyle(left, height)}
      onMouseDown={handlers.onSelect}
      onContextMenu={menuAt(handlers.onMenu)}
    >
      <HeaderContent
        {...{ selected, handlers }}
        axis="row"
        index={row}
        label={String(row)}
      />
      {children}
    </div>
  )
}
