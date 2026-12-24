/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  drawnForHeaders,
  drawnSessionMark,
} from '@/presentation/islands/runtime/drawn-session-mark'
import { arrangementOf } from './kept-arrangement'
import { startingVisibility, type OpeningLayout } from './use-ui-state'
import type { SetupContext } from './setup/setup-params'
import type { EffectiveLayout } from './setup/use-effective-layout'
import type { DataTableInstance } from './table-features'

/**
 * Keep a signed-in reader's arrangement of the grid: store it 500 ms after her
 * last change, in one request carrying the whole kept shape, and forget it on
 * Reset view.
 *
 * The grid opened from the arrangement the server stamped, so nothing is sent
 * at mount: only a change from what was last stored is. Opening on the table's
 * default view is no change either: its columns and grouping join the author's
 * arrangement she is measured against (`ui.opening`). A failed store is not
 * announced — her arrangement stays for the visit, and her next change sends it
 * again. A visitor's grid, and one with no key (the operator console), has no
 * `viewState` and sends nothing. Per-reader state, like a favourite: not a
 * record write, so nothing is announced to the change feed. Every store and
 * forget names the session the page was drawn for, so a page left open from a
 * previous reader keeps nothing for the next one (`drawn-session-mark.ts`).
 */

/** How long after the reader's last change her arrangement is stored. */
const SAVE_DELAY_MS = 500

/** The address of one key's arrangement: the key is one URL-encoded segment. */
const addressOf = (key: string): string => `/api/view-state/${encodeURIComponent(key)}`

/** The author's arrangement, as kept: nothing differs from it. */
const AUTHOR_ARRANGEMENT = '{}'

/** The reader's arrangement now, as the JSON it is kept in. */
function useArrangement(ctx: SetupContext, layout: EffectiveLayout, table: DataTableInstance) {
  const { ui, params } = ctx
  const { tableState } = layout
  const { opening } = ui
  const fields = new Set(
    table.getAllLeafColumns().flatMap((column) => column.columnDef.meta?.field ?? [])
  )
  return JSON.stringify(
    arrangementOf({
      fields,
      visibility: ui.columnVisibility,
      authorVisibility: opening?.visibility ?? startingVisibility(params.columnConfig),
      order: ui.columnOrder,
      authorOrder: opening?.order,
      sizing: tableState.columnSizing,
      rowHeight: ui.rowHeight,
      grouping: ui.grouping,
      configuredGroup: opening?.group ?? params.groupByConfig?.field,
      sorting: tableState.sorting,
      pageSize: tableState.pagination.pageSize,
      authorPageSize: layout.authorPageSize,
    })
  )
}

/** Send one request to the arrangement route, never awaited by the grid; whether it was kept. */
const send = (key: string, init: RequestInit): Promise<boolean> =>
  fetch(addressOf(key), { ...init, credentials: 'same-origin', keepalive: true }).then(
    (response) => response.ok,
    () => false
  )

/** Send a waiting store when the reader leaves the page, or the grid unmounts. */
function useFlushOnLeave(flush: () => void): void {
  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [flush])
}

/** A store waiting for the reader's burst of changes to end. */
interface PendingStore {
  readonly timer: ReturnType<typeof setTimeout>
  readonly arrangement: string
}

/** Return the grid's columns and grouping to the author's: the default view's it opened on, if any. */
function resetToAuthor(ui: SetupContext['ui'], authorVisibility: Record<string, boolean>): void {
  const { opening } = ui
  ui.setColumnVisibility({ ...(opening?.visibility ?? authorVisibility) })
  ui.setColumnOrder([...(opening?.order ?? [])])
  ui.setGrouping(opening?.group === undefined ? undefined : { field: opening.group })
}

/**
 * Whether the grid has just opened on its table's default view, with no change
 * of the reader's waiting: opening on it is where the grid starts, so the
 * arrangement it draws then counts as the one stored.
 */
function useOpenedNow(
  pending: RefObject<PendingStore | undefined>
): (opening: OpeningLayout | undefined) => boolean {
  const openedOn = useRef<OpeningLayout | undefined>(undefined)
  return useCallback(
    (opening) => {
      if (openedOn.current === opening) return false
      openedOn.current = opening
      return pending.current === undefined
    },
    [pending]
  )
}

/**
 * Store the arrangement after each burst of changes, and the Reset view that
 * returns the grid to its author's and forgets it — offered only while her
 * arrangement differs from the author's. A store still waiting when the reader
 * leaves the page (a reload, another address, the grid unmounted) is sent then,
 * so a change made just before leaving is not lost.
 */
export function useKeptViewState(
  ctx: SetupContext,
  layout: EffectiveLayout,
  table: DataTableInstance
): { readonly onResetView?: () => void } {
  const key = ctx.params.viewState?.key
  const arrangement = useArrangement(ctx, layout, table)
  // What is stored now: the arrangement the grid opened with, then each one sent.
  const stored = useRef<string | undefined>(arrangement)
  const pending = useRef<PendingStore | undefined>(undefined)
  const openedNow = useOpenedNow(pending)
  // The session the page was drawn for, read once as the grid starts.
  const [mark] = useState(drawnSessionMark)

  const flush = useCallback(() => {
    const waiting = pending.current
    if (key === undefined || waiting === undefined) return
    clearTimeout(waiting.timer)
    pending.current = undefined
    stored.current = waiting.arrangement
    const body = JSON.stringify({ state: JSON.parse(waiting.arrangement) as unknown })
    const headers = { 'Content-Type': 'application/json', ...drawnForHeaders(mark) }
    void send(key, { method: 'PUT', headers, body }).then((kept) => {
      // Not kept: the next change sends the whole arrangement again.
      if (!kept && stored.current === waiting.arrangement) stored.current = undefined
    })
  }, [key, mark])

  useEffect(() => {
    if (openedNow(ctx.ui.opening)) {
      stored.current = arrangement
      return
    }
    clearTimeout(pending.current?.timer)
    pending.current = undefined
    if (key === undefined || arrangement === stored.current) return
    pending.current = { timer: setTimeout(flush, SAVE_DELAY_MS), arrangement }
  }, [key, arrangement, flush, openedNow, ctx.ui.opening])

  useFlushOnLeave(flush)

  const { ui, params } = ctx
  const { tableState } = layout
  const onResetView = useCallback(() => {
    if (key === undefined) return
    clearTimeout(pending.current?.timer)
    pending.current = undefined
    stored.current = AUTHOR_ARRANGEMENT
    resetToAuthor(ui, startingVisibility(params.columnConfig))
    ui.setRowHeight(undefined)
    tableState.setSorting([])
    tableState.setColumnSizing({})
    tableState.setPagination({ pageIndex: 0, pageSize: layout.authorPageSize })
    void send(key, { method: 'DELETE', headers: drawnForHeaders(mark) })
  }, [key, mark, ui, params.columnConfig, tableState, layout.authorPageSize])

  return key !== undefined && arrangement !== AUTHOR_ARRANGEMENT ? { onResetView } : {}
}
