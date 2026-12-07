/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { usePhoneViewport } from '../../hooks/use-phone-viewport'
import { useViewportBelow } from './use-narrow-viewport'
import type { DataTableIslandProps } from './island-props'
import type { DataTableColumn } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** Below `md` a phone has no room for a trailing column of buttons. */
const BELOW_MD_QUERY = '(max-width: 767.98px)'

type ActionColumn = Extract<DataTableColumn, { readonly type: 'actions' }>
type RowClick = NonNullable<DataTableIslandProps['onRowClick']>

type ItemAction = ActionColumn['actions'][number]['action']
type FetchItemAction = Extract<ItemAction, { readonly type: 'fetch' }>

/** A `fetch` that only drives the browser to its `url`. */
const isNavigateFetch = (action: ItemAction): action is FetchItemAction =>
  'type' in action && action.type === 'fetch' && action.mode === 'navigate'

const isActionColumn = (column: DataTableColumn): column is ActionColumn =>
  'type' in column && column.type === 'actions'

/**
 * The row's "Open", read off its action columns: the first item that only
 * NAVIGATES — a `fetch` in `navigate` mode that asks nothing first (`confirm`),
 * edits nothing (`editSelect`) and is on every row (`visibleWhen`). Anything
 * else is a gesture with a consequence, and a tap on a row must never be one.
 */
function openItemOf(columns: readonly DataTableColumn[]): RowClick | undefined {
  const item = columns
    .filter(isActionColumn)
    .flatMap((column) => column.actions)
    .find(
      ({ action, confirm, editSelect, visibleWhen }) =>
        isNavigateFetch(action) &&
        confirm === undefined &&
        editSelect === undefined &&
        visibleWhen === undefined
    )
  const action = item?.action
  if (action === undefined || !isNavigateFetch(action)) return undefined
  return action.openInNewTab === true
    ? { type: 'navigate', path: action.url, openInNewTab: true }
    : { type: 'navigate', path: action.url }
}

/** A grid read as items: each item draws the row's actions, as buttons or as its menu. */
const keepsItemActionColumns = (props: DataTableIslandProps): boolean =>
  props.phoneLayout !== undefined && props.phoneLayout !== 'scroll'

/**
 * The grid as a phone reads it.
 *
 * Below `md` the trailing action column is the part a phone cuts off, and the
 * row itself is the natural target for a thumb. So when the grid has somewhere
 * to OPEN a row — its declared `onRowClick`, else its action column's
 * navigate-only Open — the row becomes the tap target for it and every action
 * column is dropped; the actions stay reachable from what the row opens. A grid
 * with nowhere to open keeps its columns: its actions are then reached by
 * scrolling sideways, under the scroll edge.
 *
 * The panel `rowExpand` builds (`rowExpandPanel`) is not somewhere to open in
 * that sense: it carries only fields, so dropping the columns for it would leave
 * the actions reachable from nowhere. Its row keeps opening the panel, and the
 * columns stay unless a navigate-only Open item is there to take the tap.
 *
 * A grid read as items keeps its action columns: each item ends with the
 * row's actions, as its buttons (`rowActions.display: inline`) or as its one
 * Actions button (`display: menu`).
 *
 * Above `md`, or with no open target, the props come back untouched.
 */
export function phoneRowOpen(props: DataTableIslandProps, belowMd: boolean): DataTableIslandProps {
  const { columns } = props
  if (!belowMd || columns === undefined || !columns.some(isActionColumn)) return props
  const authored = props.rowExpandPanel === true ? undefined : props.onRowClick
  const onRowClick = authored ?? openItemOf(columns)
  if (onRowClick === undefined) return props
  const kept = keepsItemActionColumns(props)
    ? columns
    : columns.filter((column) => !isActionColumn(column))
  return { ...props, onRowClick, columns: kept }
}

/** {@link phoneRowOpen}, following the viewport live. */
export function usePhoneRowOpen(props: DataTableIslandProps): DataTableIslandProps {
  const belowMd = useViewportBelow(BELOW_MD_QUERY)
  return useMemo(() => phoneRowOpen(props, belowMd), [props, belowMd])
}

/** Whether the grid reads as items now: `rows` on a phone, `rows-always` at every width. */
export function useReadsAsItems(phoneLayout: DataTableIslandProps['phoneLayout']): boolean {
  return usePhoneViewport(phoneLayout === 'rows') || phoneLayout === 'rows-always'
}
