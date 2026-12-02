/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useContext } from 'react'
import {
  computeTableFillScrollClasses,
  computeTablePagerClasses,
  computeTableToolbarButtonClasses,
} from '@/presentation/design/table-default-classes'
import { usePhoneViewport } from '../../../hooks/use-phone-viewport'
import { LoadMoreButton } from '../../../parts/load-more-button'
import { GridInfiniteFooter } from '../../pagination/grid-infinite-footer'
import { pageSizeOffer } from '../../pagination/page-size-offer'
import { PaginationControls } from '../../pagination/pagination-controls'
import { ReadAheadMark } from '../../pagination/read-ahead-mark'
import { useSpansPages } from '../../pagination/use-spans-pages'
import { SessionControls } from '../../view-options/session-controls'
import { ToolbarViewOptions } from '../../view-options/toolbar-view-options'
import { SelectionBar } from '../bulk-actions'
import { drawsCompactFill } from '../fill-empty'
import { GridCaptionContext } from '../grid-caption'
import { LoadingStatus } from '../grid-frame-parts'
import { TableContent } from '../table-content'
import { PhoneAddRow, PhoneRows } from './phone-rows'
import { PhoneSkeletonItems } from './phone-skeleton-items'
import type { GridBodyProps } from '../view-props'

/**
 * Does a pager belong on this edge of the grid?
 *
 * `position` is the author's placement request and defaults to `bottom`, which
 * is what every grid drew before the key was read — so an omitted `position`
 * keeps its pager exactly where it has always been. `both` is the only value
 * that answers `true` twice, and it is answered per edge rather than by
 * counting, so the two call sites below stay independent of each other.
 *
 * A cursor-paginated feed suppresses the pager on BOTH edges: a numbered pager
 * and a cursor continuation are alternative answers to "where am I in this
 * list", never both, so a declared `pagination` yields to the feed's own shape
 * rather than inventing a total for it.
 */
function showsPagerAt(props: GridBodyProps, edge: 'top' | 'bottom'): boolean {
  if (!props.paginationConfig || props.cursorPaged) return false
  // A load-more grid is one list, so it has no page to number and no page size
  // for the reader to pick — the size is the author's.
  if (props.paginationConfig.style === 'loadMore' || props.paginationConfig.style === 'infinite')
    return false
  const position = props.paginationConfig.position ?? 'bottom'
  return position === edge || position === 'both'
}

/**
 * A field column the grid starts without (`visible: hidden`): its way back is
 * the View menu, so a one-page grid keeps the menu while one is hidden.
 */
function hidesAField(table: GridBodyProps['table']): boolean {
  return table
    .getAllLeafColumns()
    .some((column) => column.columnDef.meta?.field !== undefined && !column.getIsVisible())
}

/**
 * The toolbar View menu: on a grid of several pages, while a field waits
 * hidden, or while the rows read as items, which have no header to sort from.
 */
function drawsToolbarView(props: GridBodyProps, spansPages: boolean, items: boolean): boolean {
  return props.viewOptions === 'toolbar' && (spansPages || items || hidesAField(props.table))
}

/**
 * The pager above the rows. Held while the first read is out, so a grid of
 * several pages does not shift its rows down when the count arrives; a grid
 * whose rows fit on one page drops it then.
 */
function drawsTopPager(props: GridBodyProps, spansPages: boolean): boolean {
  return showsPagerAt(props, 'top') && (spansPages || props.unanswered)
}

/** The pager above the rows: the range summary and the steps, nothing else. */
function GridPager({ props }: { readonly props: GridBodyProps }) {
  return (
    <PaginationControls
      table={props.table}
      total={props.totalRecords}
      reading={props.unanswered}
      pageSizeOptions={pageSizeOffer(props.paginationConfig)}
      position="top"
    />
  )
}

/**
 * The bottom bar, 36px, under the rows: the range summary on the left — or, once
 * rows are checked, the selection in its place — and on the right the reader's
 * session controls, then the page size and the steps when the grid numbers its
 * pages. It is drawn whenever the grid numbers its pages OR its rows can be
 * checked, whatever its `layout`: a selectable grid always has somewhere to say
 * what is selected and what can be done with it.
 */
function BottomBar({ props, paged }: { readonly props: GridBodyProps; readonly paged: boolean }) {
  const { selection } = props
  // On a phone, or in a bar as narrow as one, the menus are one View menu, so
  // the bar stays one line.
  return (
    <PaginationControls
      table={props.table}
      total={props.totalRecords}
      reading={props.unanswered}
      pageSizeOptions={pageSizeOffer(props.paginationConfig)}
      position="bottom"
      paged={paged}
      leading={
        selection !== undefined && selection.selectedCount > 0 ? (
          <SelectionBar {...selection} />
        ) : undefined
      }
      trailing={
        props.viewOptions === 'toolbar'
          ? undefined
          : (compact: boolean) => (
              <SessionControls
                {...props.session}
                frame={compact ? 'view' : 'bar'}
              />
            )
      }
    />
  )
}

/**
 * The rows, and the pagers that say where in the list they sit.
 *
 * `pagination.position` is honoured as DOCUMENT ORDER, which is the only thing
 * "above the grid" can mean to a reader or to a screen reader: the top pager is
 * emitted before `TableContent`, the bottom one after it, and `both` emits the
 * two. Ordering them with CSS instead would leave the reading order saying the
 * opposite of what the page shows.
 *
 * The two pagers are separate elements in two fixed slots of this fragment
 * rather than one element moved between them, so React keeps them distinct by
 * position and neither needs a key. `PaginationControls` is stateless with
 * respect to placement — it reads the table instance — so drawing it twice
 * needs no new state either.
 */
export function GridBody(gridProps: GridBodyProps) {
  // `phoneLayout: rows` swaps the grid for items on a phone, and only there;
  // `rows-always` at every width. Only while there are rows to read, or while
  // they load (placeholder items) or failed to (the list holds its place): an
  // empty grid keeps its empty message. The New row entry follows the items.
  const phone = usePhoneViewport(gridProps.phoneLayout === 'rows')
  const { grid } = gridProps
  const empty = grid.table.getRowModel().rows.length === 0 && !grid.isLoading && !grid.unanswered
  const phoneRows = (phone || gridProps.phoneLayout === 'rows-always') && !empty
  // Items carry no column headers, so their sort is offered by the view
  // options, beside Group by; a grid drawn as a table offers it in its headers.
  const props = phoneRows
    ? { ...gridProps, session: { ...gridProps.session, offersSort: true } }
    : gridProps
  // A grid whose rows fit on one page draws no page navigation and no View
  // menu (unless a field waits hidden behind it, or its rows read as items):
  // one count line says what it holds.
  const spansPages = useSpansPages({
    table: props.table,
    total: props.totalRecords,
  })
  return (
    <>
      {drawsToolbarView(props, spansPages, phoneRows) && (
        <ToolbarViewOptions
          session={props.session}
          channel={props.viewChannel}
        />
      )}
      {drawsTopPager(props, spansPages) && <GridPager props={props} />}
      {phoneRows ? <PhoneItems grid={props.grid} /> : <TableContent {...props.grid} />}
      <GridFooter
        {...props}
        spansPages={spansPages}
      />
    </>
  )
}

/**
 * The grid read as items, and its New row entry. Under `layout: fill` they
 * scroll in the box a table's rows would, so the pager below stays on screen.
 */
function PhoneItems({ grid }: { readonly grid: GridBodyProps['grid'] }) {
  const items = (
    <>
      <LoadingStatus loading={grid.isLoading} />
      {grid.isLoading ? (
        <PhoneSkeletonItems ariaLabel={grid.ariaLabel} />
      ) : (
        <PhoneRows
          table={grid.table}
          ariaLabel={grid.ariaLabel}
          onRowClickAction={grid.onRowClickAction}
          tableName={grid.tableName}
        />
      )}
      <PhoneAddRow grid={grid} />
    </>
  )
  if (grid.layout !== 'fill') return items
  return (
    <div className={computeTableFillScrollClasses({ rowHeight: grid.currentRowHeight })}>
      {items}
    </div>
  )
}

/**
 * Whether the bottom bar numbers pages and holds the selection. A filling grid
 * holding no row has nothing to page through or check, so it draws neither.
 * A bar that turns pages reads the next one ahead once it is in view.
 */
function footerBars(props: GridBodyProps & { readonly spansPages: boolean }): {
  readonly paged: boolean
  readonly selectable: boolean
  readonly readNext: (() => void) | undefined
} {
  const compact = drawsCompactFill(props.grid.layout, {
    ...props.grid,
    rowCount: props.table.getRowModel().rows.length,
  })
  const paged = showsPagerAt(props, 'bottom') && !compact
  return {
    paged,
    selectable: props.selection !== undefined && !compact,
    readNext: paged && props.spansPages ? props.readNextPage : undefined,
  }
}

const LOAD_MORE_FOOTER_CLASSES = `${computeTablePagerClasses({ position: 'bottom' })} justify-center`

/**
 * The bottom bar, and the continuation control beneath it — for a cursor feed
 * and for a table grid that loads page by page. The continuation is drawn only
 * while more rows exist: at the end there is nothing to offer.
 */
function GridFooter(props: GridBodyProps & { readonly spansPages: boolean }) {
  const { paged, selectable, readNext } = footerBars(props)
  // A caption is drawn in the bottom bar, so a grid declaring one always has it.
  const captioned = useContext(GridCaptionContext) !== undefined
  return (
    <>
      <ReadAheadMark read={readNext} />
      {[paged, selectable, captioned].includes(true) && (
        <BottomBar
          props={props}
          paged={paged && props.spansPages}
        />
      )}
      {props.onLoadMore && props.paginationConfig?.style === 'infinite' && (
        <GridInfiniteFooter
          loaded={props.table.getRowModel().rows.length}
          total={props.totalRecords}
          hasMore={props.hasMore}
          isLoading={props.isLoadingMore}
          onLoadMore={props.onLoadMore}
          footerClassName={LOAD_MORE_FOOTER_CLASSES}
          buttonClassName={computeTableToolbarButtonClasses({ disabled: props.isLoadingMore })}
        />
      )}
      {props.onLoadMore && props.hasMore && props.paginationConfig?.style !== 'infinite' && (
        <LoadMoreButton
          onClick={props.onLoadMore}
          isLoading={props.isLoadingMore}
          label="Load more"
          // The same footer chrome the page-number pager wears — it stands in
          // the same place and answers the same question — with its single
          // button centred.
          footerClassName={LOAD_MORE_FOOTER_CLASSES}
          buttonClassName={computeTableToolbarButtonClasses({ disabled: props.isLoadingMore })}
          buttonSize="default"
        />
      )}
    </>
  )
}
