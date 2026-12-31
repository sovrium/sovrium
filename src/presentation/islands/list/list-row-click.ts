/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A list item opens its record the way a grid row does (DEC-189): the list's
 * `onRowClick` is the grid's — `openSheet` opens the named drawer on the
 * item's record (the drawer then names itself and the record in the address,
 * `?record=<id>&drawer=<id>` — DEC-196), `navigate` follows a path with the
 * item's `$record.*` values, `fill` writes one of them into a form control
 * on the page (a composer's saved scripts), and `seek` moves a player on the
 * page to the moment the item names (a transcript line).
 *
 * ONE handler, on the list: a click or an Enter lands on some element inside
 * an item, and the item it belongs to is found from the event, so a list of a
 * hundred items does not allocate a hundred closures per render.
 */

import { createElement, useCallback, type ReactNode, type SyntheticEvent } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import { useRecordSelectionToggle } from '../hooks/use-lazy-shared-filter-publisher'
import {
  cardPathClick,
  openCardDrawer,
  opensCurrentPage,
  seekFromCard,
} from '../runtime/card-click'
import { fillFromCard } from '../runtime/fill-dispatch'
import type { SharedFilterPublisherConfig } from '../hooks/use-shared-filter-publisher'

type Row = Readonly<Record<string, unknown>>

interface RowClick {
  readonly type?: unknown
  readonly path?: unknown
  readonly target?: unknown
  readonly value?: unknown
  readonly time?: unknown
  readonly play?: unknown
  readonly action?: unknown
  readonly component?: unknown
}

/**
 * Run the list's row action for one record — the click a card takes, from the
 * one module the card islands share: a navigate path the record fills stays on
 * this site, and nothing the record holds can turn it into another origin or a
 * script.
 */
function runRowClick(click: RowClick, record: Row, table: string | undefined): void {
  if (click.type === 'navigate' && typeof click.path === 'string') {
    cardPathClick(substituteRecordVars(click.path, record))?.()
    return
  }
  if (click.type === 'fill') {
    fillFromCard(click, record)
    return
  }
  if (click.type === 'seek') {
    seekFromCard(click, (template) => substituteRecordVars(template, record))
    return
  }
  if (click.action === 'openSheet' && typeof click.component === 'string') {
    openCardDrawer(click.component, record, table)
  }
}

/**
 * The title of an item whose click navigates, as a link to the address that
 * click follows, through the same same-site check (a refused address leaves
 * the title as text); `undefined` for any other action. Followed in this tab,
 * as the item's click is.
 *
 * The caller passes no click while one is withheld: the rows the server drew
 * hold no control until the list's read answers, and an item with no title
 * keeps its own tab stop rather than losing it to a link it does not have.
 */
export function listItemTitleLink(
  onRowClick: unknown
): ((title: string | undefined, record: Row) => ReactNode) | undefined {
  const click = onRowClick as RowClick | null | undefined
  if (click?.type !== 'navigate') return undefined
  return (title, record) => {
    // The schema holds a `navigate` action's `path` to a string.
    const href = toSafeRedirectPath(substituteRecordVars(click.path as string, record))
    return title && href && createElement('a', { href }, title)
  }
}

/**
 * Whether an item opens the page being read, for a list whose click navigates;
 * `undefined` for any other action. The list and the board mark that item
 * current, so the reader sees where they are among the records.
 */
export function listItemCurrent(onRowClick: unknown): ((record: Row) => boolean) | undefined {
  const click = onRowClick as RowClick | null | undefined
  if (click?.type !== 'navigate') return undefined
  return (record) => opensCurrentPage(substituteRecordVars(click.path as string, record))
}

/** The item an event landed on, as its index among the list's items. */
function itemIndexOf(event: SyntheticEvent<HTMLUListElement>): number {
  const item = (event.target as Element).closest('[data-list-item]')
  return item === null ? -1 : Array.prototype.indexOf.call(event.currentTarget.children, item)
}

/**
 * The list's item handler, or `undefined` when it declares neither an
 * `onRowClick` nor a `publishes` — a list that publishes the item a reader
 * selects toggles that selection on the same click.
 */
export function useListRowClick(
  onRowClick: unknown,
  records: readonly Row[],
  table: string | undefined,
  publishes: SharedFilterPublisherConfig | undefined
): ((event: SyntheticEvent<HTMLUListElement>) => void) | undefined {
  const select = useRecordSelectionToggle(publishes)
  const hasRowClick = typeof onRowClick === 'object' && onRowClick !== null
  const handler = useCallback(
    (event: SyntheticEvent<HTMLUListElement>) => {
      if ('key' in event && event.key !== 'Enter') return
      // An item's own link follows itself: running the row click too would navigate twice.
      if ((event.target as Element).closest('a')) return
      const record = records[itemIndexOf(event)]
      if (record === undefined) return
      select?.(record['id'])
      if (hasRowClick) runRowClick(onRowClick as RowClick, record, table)
    },
    [onRowClick, records, table, select, hasRowClick]
  )
  return hasRowClick || select !== undefined ? handler : undefined
}
