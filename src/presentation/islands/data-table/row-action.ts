/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useSyncExternalStore } from 'react'
import { dispatch as dispatchIslandEvent } from '../runtime/event-bus'
import { followRecordAddress, loadNavigationRule } from '../runtime/request-address'
import { rowListWindow, siblingRowIds } from './row-identity'
import { seekFromRow } from './row-seek'
import type { DataRowContext } from './data-row-types'
import type { DataTableCell, DataTableRow } from './island/table-features'
import type { KeyboardEvent } from 'react'

/** What a row's action reads off its grid: the declared action, the table, the selection mode. */
export type RowActionContext = Pick<
  DataRowContext,
  'onRowClickAction' | 'tableName' | 'selectionMode'
>

/**
 * A row click that navigates follows its configured `path`, filled from the
 * clicked row under the one navigation rule (`recordDestination`): a value
 * inside a written path is one segment of it, and a row holding the whole
 * address names a page of the app or an address on another site, which opens in
 * a new tab, and one the config writes behind `mailto:` or `tel:` is handed to
 * the reader's mail or phone program. A path that leads nowhere is not
 * followed. A `seek` moves a player on the page to the moment the row holds.
 */
export function performRowAction(row: DataTableRow, ctx: RowActionContext, target?: Element): void {
  const action = ctx.onRowClickAction
  // Schema-driven onRowClick wins over single-select toggle (the checkbox still selects).
  if (action?.type === 'navigate') {
    void followRecordAddress(action.path, row.original, action.openInNewTab).then((followed) => {
      // An address the follower did not take is the row's own link to follow.
      if (!followed) target?.querySelector<HTMLElement>('[data-row-link]')?.click()
    })
    return
  }
  // PG-04: openSheet dispatch — `sovrium:open-drawer` for the named drawer,
  // carrying the clicked row's record and the ids of the rows on screen, in
  // their order, for the drawer's Previous / Next — and where that page sits in
  // the whole list, for its `n of N`.
  if (action?.type === 'openSheet') {
    dispatchIslandEvent('sovrium:open-drawer', {
      id: action.component,
      record: row.original,
      siblings: siblingRowIds(target),
      ...rowListWindow(target),
      // A system-backed grid has no table: its name is `''`, which would match
      // no form at all, so it names none and the drawer binds as before.
      ...(ctx.tableName ? { table: ctx.tableName } : {}),
    })
    return
  }
  if (action?.type === 'seek') return seekFromRow(action, row)
  if (ctx.selectionMode !== 'single') return
  // For single selection, deselect all others and toggle this row
  row.toggleSelected(!row.getIsSelected())
}

/** The link a navigating row holds: the address its click follows, and whether in a new tab. */
export interface RowLink {
  readonly href: string
  readonly newTab: boolean
}

/** The navigation rule, once loaded: where a path filled from a row leads. */
type DestinationRule = Awaited<ReturnType<typeof loadNavigationRule>>['recordDestination']

/**
 * The rule is loaded by the first grid whose rows navigate, never by a grid
 * whose rows do not: until it arrives a row draws no link, and a click on it
 * waits for the same load.
 */
const ruleStore: { rule?: DestinationRule; loading?: Promise<void> } = {}
const waitingRows = new Set<() => void>()

const whenRuleLoads = (redraw: () => void): (() => void) => {
  waitingRows.add(redraw)
  ruleStore.loading ??= loadNavigationRule().then(
    ({ recordDestination }) => {
      ruleStore.rule = recordDestination
      waitingRows.forEach((row) => row())
    },
    // The rule could not be loaded: rows stay without a link.
    () => undefined
  )
  return () => {
    waitingRows.delete(redraw)
  }
}

const nothingToStop = (): void => undefined
const neverRedraws = (): (() => void) => nothingToStop
const loadedRule = (): DestinationRule | undefined => ruleStore.rule
const noRule = (): undefined => undefined

/**
 * The link of a row whose `onRowClick` navigates: the same destination the
 * click follows, so a row whose address leads nowhere holds no link. Any other
 * row action draws none.
 */
function rowLinkOf(
  row: DataTableRow,
  ctx: RowActionContext,
  rule: DestinationRule | undefined
): RowLink | undefined {
  const action = ctx.onRowClickAction
  if (action?.type !== 'navigate') return undefined
  const to = rule?.(action.path, row.original)
  return to && { href: to.href, newTab: to.apart === true || action.openInNewTab === true }
}

/**
 * R3: a row carrying a row action is focusable and answers Enter (a bare
 * `<tr onClick>` has no keyboard route). The `target !== currentTarget` guard
 * keeps an Enter inside a cell (or its open editor) from firing it too.
 */
export const rowEnterHandler =
  (activate: (target?: Element) => void) =>
  (e: KeyboardEvent<HTMLTableRowElement>): void => {
    if (e.target !== e.currentTarget || e.key !== 'Enter') return
    e.preventDefault()
    activate(e.currentTarget)
  }

/**
 * Where a navigating row's link goes: its first field column. That link is
 * the row's one tab stop, so the row itself is then no longer focusable.
 */
export function useRowLinkPlacement(
  row: DataTableRow,
  cells: readonly DataTableCell[],
  ctx: DataRowContext
): { readonly link?: RowLink; readonly linkCellId?: string } {
  const navigates = ctx.onRowClickAction?.type === 'navigate'
  const rule = useSyncExternalStore(navigates ? whenRuleLoads : neverRedraws, loadedRule, noRule)
  const link = rowLinkOf(row, ctx, rule)
  if (link === undefined) return {}
  return { link, linkCellId: cells.find((cell) => cell.column.columnDef.meta?.field)?.column.id }
}
