/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The menu a row or column header opens, on shadcn's context-menu anatomy and
 * base-nova's dropdown-menu classes: a `menu` of `menuitem` buttons under the
 * header, whether a right-click or a key opened it. The
 * first item takes the focus; the arrows, Home and End move it; Escape, Tab
 * or a press outside closes the menu and gives the focus back to the header.
 */

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react'
import { SHEET_MENU } from '@/presentation/design/spreadsheet-default-classes'
import { SHEET_MENU_ITEM, SHEET_MENU_ITEM_DESTRUCTIVE, SheetDrawnClasses } from './sheet-classes'
import { sheetMenuPlacement } from './sheet-menus'
import { menuItemAfter, type SheetSelection } from './sheet-navigation'

/** One action of the menu. */
export interface HeaderMenuItem {
  readonly label: string
  readonly run: () => void
  /** Shown but unavailable: activating it does nothing and leaves the menu open. */
  readonly disabled?: boolean
  /** A destructive action is drawn as one. */
  readonly variant?: 'destructive'
  /** A switch (`menuitemcheckbox`): whether it is on; activating it leaves the menu open. */
  readonly checked?: boolean
  /** Drawn under a separator. */
  readonly separated?: boolean
}

/** An open menu: whose header, what it is for, where it opens and what it offers. */
export interface HeaderMenuState {
  readonly at: SheetSelection
  readonly label: string
  readonly x: number
  readonly y: number
  readonly items: readonly HeaderMenuItem[]
  /** Why the items are unavailable, drawn under them and naming the menu's description. */
  readonly note?: string
}

/**
 * Where the menu is drawn: under its header, then, once it has measured its
 * own box (a layout effect, before it is painted), moved to stay in the window.
 */
function usePlacement(ref: RefObject<HTMLDivElement | null>, menu: HeaderMenuState): CSSProperties {
  const [placed, setPlaced] = useState<{ readonly x: number; readonly y: number }>(menu)
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (box === undefined) return
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    setPlaced(sheetMenuPlacement(menu, box, viewport))
  }, [ref, menu])
  return { left: placed.x, top: placed.y }
}

/** The menu's items, in order. */
const itemsOf = (menu: HTMLElement | null): HTMLElement[] =>
  Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])

/** Move the focus among the items as {@link menuItemAfter} says. */
function focusNext(menu: HTMLElement | null, key: string): boolean {
  const items = itemsOf(menu)
  const at = items.findIndex((item) => item === document.activeElement)
  const next = menuItemAfter(key, at, items.length)
  if (next === undefined) return false
  items[next]?.focus()
  return true
}

/**
 * A press outside the menu closes it, as a click away from a menu does; a
 * press on the button that opened it is left to that button, which toggles.
 */
function useClosedByOutsidePress(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  trigger?: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const { target } = event
      if (!(target instanceof Node) || ref.current?.contains(target)) return
      if (trigger?.current?.contains(target) !== true) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [ref, onClose, trigger])
}

/**
 * One item: a destructive one drawn as such, an unavailable one doing nothing
 * and leaving the menu open, a switch saying whether it is on and leaving the
 * menu open.
 */
function MenuItem({
  item,
  onClose,
}: {
  readonly item: HeaderMenuItem
  readonly onClose: () => void
}): ReactElement {
  const disabled = item.disabled === true
  const toggles = item.checked !== undefined
  return (
    <>
      {item.separated === true && (
        <div
          role="separator"
          className="bg-border -mx-1 my-1 h-px"
        />
      )}
      <button
        type="button"
        role={toggles ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={item.checked}
        tabIndex={-1}
        data-slot="context-menu-item"
        data-variant={item.variant}
        aria-disabled={disabled ? true : undefined}
        data-disabled={disabled ? '' : undefined}
        className={item.variant === 'destructive' ? SHEET_MENU_ITEM_DESTRUCTIVE : SHEET_MENU_ITEM}
        onClick={() => {
          if (disabled) return
          if (!toggles) onClose()
          item.run()
        }}
      >
        {item.label}
      </button>
    </>
  )
}

export function SheetHeaderMenu({
  menu,
  onClose,
  trigger,
}: {
  readonly menu: HeaderMenuState
  readonly onClose: () => void
  /** The button that opened the menu, when a press on it toggles the menu rather than closing it. */
  readonly trigger?: RefObject<HTMLElement | null>
}): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null)
  const noteId = `${useId()}-note`
  const placement = usePlacement(ref, menu)

  useEffect(() => {
    itemsOf(ref.current)[0]?.focus()
  }, [])

  useClosedByOutsidePress(ref, onClose, trigger)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose()
      return
    }
    if (focusNext(ref.current, event.key)) event.preventDefault()
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={menu.label}
      aria-describedby={menu.note === undefined ? undefined : noteId}
      data-slot="context-menu-content"
      data-open=""
      className={useContext(SheetDrawnClasses)?.['menu'] ?? SHEET_MENU}
      style={placement}
      onKeyDown={onKeyDown}
    >
      {menu.items.map((item) => (
        <MenuItem
          key={item.label}
          item={item}
          onClose={onClose}
        />
      ))}
      {menu.note !== undefined && (
        <div
          role="none"
          id={noteId}
          className="text-muted-foreground max-w-56 px-1.5 py-1 text-xs"
        >
          {menu.note}
        </div>
      )}
    </div>
  )
}
