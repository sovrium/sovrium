/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useRef, type RefObject } from 'react'
import { dispatch, subscribe } from '../../runtime/event-bus'
import { rowIdOf, rowListWindow, siblingRowIds } from '../row-identity'
import { resolveRowClickAction } from './entry-wiring'
import type { DataTableIslandProps } from './island-props'
import type { DataTableRow } from './table-features'

/**
 * A drawer opened from its address (`?record=`) is in the state a click on
 * that row gives: this grid, when its rows open the drawer and it shows the
 * record, hands the drawer the list a click would — the same ids, in the
 * grid's order and filter, and the same place in the whole list. The rows are
 * the ones the page's answer carried, so the list costs no read.
 *
 * It tells the drawer once its rows are drawn, and again when a drawer opened
 * from its address asks: either may be on screen first.
 *
 * Whenever the rows it draws change (someone's change reached the grid, a
 * filter dropped a row), it tells a drawer walking the list it handed out
 * which rows it draws now, so the drawer steps through and counts the grid as
 * it stands (`sovrium:opening-list-change`), with no read of its own.
 */

/** The record the address names for drawer `drawerId`, if it names one for it. */
const addressedRecord = (drawerId: string | undefined): string | undefined => {
  if (drawerId === undefined || typeof window === 'undefined') return undefined
  const params = new URLSearchParams(window.location.search)
  const record = params.get('record')
  const drawer = params.get('drawer')
  return record !== null && record !== '' && (drawer === null || drawer === drawerId)
    ? record
    : undefined
}

/** The grid's place among the page's islands, so the first grid showing the record wins. */
const pageRank = (row: Element): number => {
  const host = row.closest('[data-island]')
  const rank =
    host === null ? -1 : Array.from(document.querySelectorAll('[data-island]')).indexOf(host)
  return rank === -1 ? Number.MAX_SAFE_INTEGER : rank
}

/** The grid's own list of rows, never that of a grid drawn inside one of its rows. */
const ROW_LIST = 'table:has(> tbody > tr[data-row-id]), ul:has(> li[data-row-id])'
const OWN_ROWS = ':scope > tbody > tr[data-row-id], :scope > li[data-row-id]'

/** The grid's own rows, as drawn. */
const ownRows = (container: HTMLElement | null): readonly Element[] =>
  Array.from(container?.querySelector(ROW_LIST)?.querySelectorAll(OWN_ROWS) ?? [])

/** Announces the list a click on the row of `record` would hand drawer `drawerId`. */
function announce(container: HTMLElement | null, drawerId: string, record: string): void {
  const rows = ownRows(container)
  const row = rows.find((item) => item.getAttribute('data-row-id') === record)
  if (row === undefined) return
  dispatch('sovrium:opening-list', {
    id: drawerId,
    record,
    siblings: siblingRowIds(row),
    ...rowListWindow(row),
    rank: pageRank(row),
  })
}

/**
 * Tells drawer `drawerId` each time the rows this grid draws change, naming
 * the list it drew before, so a drawer walking that list follows the grid.
 */
function useFollowedOpeningList(
  containerRef: RefObject<HTMLDivElement | null>,
  drawerId: string | undefined,
  drawn: string
): void {
  const before = useRef<readonly string[] | undefined>(undefined)
  useEffect(() => {
    if (drawerId === undefined) return
    const rows = ownRows(containerRef.current)
    const siblings = rows.map((row) => row.getAttribute('data-row-id') ?? '').filter(Boolean)
    const was = before.current
    before.current = siblings
    if (was === undefined || was.join(' ') === siblings.join(' ')) return
    dispatch('sovrium:opening-list-change', {
      id: drawerId,
      before: was,
      siblings,
      ...rowListWindow(rows[0]),
    })
  }, [containerRef, drawerId, drawn])
}

/**
 * Hands a drawer opened from its address the list of this grid, following the
 * rows on screen, and tells a drawer walking its list when its rows change.
 */
export function useAddressedOpeningList(
  containerRef: RefObject<HTMLDivElement | null>,
  onRowClick: DataTableIslandProps['onRowClick'],
  rows: readonly DataTableRow[]
): void {
  const action = resolveRowClickAction(onRowClick)
  const drawerId = action?.type === 'openSheet' ? action.component : undefined
  const record = addressedRecord(drawerId)
  // The rows on screen matter only to a grid whose rows open a drawer.
  const drawn = drawerId === undefined ? '' : rows.map(rowIdOf).join(' ')
  useEffect(() => {
    if (drawerId !== undefined && record !== undefined)
      announce(containerRef.current, drawerId, record)
  }, [containerRef, drawerId, record, drawn])
  useFollowedOpeningList(containerRef, drawerId, drawn)
  useEffect(() => {
    if (drawerId === undefined) return undefined
    return subscribe('sovrium:opening-list-request', (detail) => {
      if (detail.id === drawerId) announce(containerRef.current, drawerId, detail.record)
    })
  }, [containerRef, drawerId])
}
