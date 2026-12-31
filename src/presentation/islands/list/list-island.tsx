/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Suspense, cloneElement, lazy } from 'react'
import { withRecordTextFields } from '@/domain/models/app/tables/record-text-service'
import { computeListShellClasses } from '@/presentation/design/list-default-classes'
import {
  renderEmptyList,
  renderItemTemplate,
  type ItemTemplate,
  type ListRowInputs,
} from '../parts/list-item-rows'
import { ReadingCue } from '../parts/reading-cue'
import { resolvePageLocale } from '../runtime/page-locale'
import { ListContinuation } from './list-continuation'
import { listItemCurrent, listItemTitleLink, useListRowClick } from './list-row-click'
import { pausedStateOf, renderListStatus } from './list-status'
import { useListRecords, type ListRecordsDataSource } from './use-list-records'
import type { FetchResult } from '../hooks/use-records-query'
import type { SharedFilterPublisherConfig } from '../hooks/use-shared-filter-publisher'
import type { RecordGroupBy } from '../parts/grouped-records'
import type { ReactElement, ReactNode } from 'react'

interface ListIslandProps extends ListRowInputs {
  /** What a click on an item does — a grid row's `onRowClick` (DEC-189). */
  readonly onRowClick?: unknown
  /** The channel the list publishes the item a reader selects on. */
  readonly publishes?: SharedFilterPublisherConfig
  readonly dataSource?: ListRecordsDataSource
  /** `listDisplay.itemTemplate`: the config, not a table field schema, drives each `<li>`. */
  readonly itemTemplate?: ItemTemplate
  /**
   * `listDisplay.loadMore`: `'button'` draws a Load more control; `'infinite'` also
   * loads the next page on scroll, announcing how many items are loaded.
   */
  readonly loadMore?: string
  readonly emptyMessage?: string
  /**
   * The most rows this list may DRAW (`listDisplay.maxItems`): a cap, not a page
   * size, so a list that has drawn its whole allowance offers no way past it.
   */
  readonly maxItems?: number
  /** `listDisplay.hideWhenEmpty`: draw nothing — no skeleton, no empty message — until a row exists. */
  readonly hideWhenEmpty?: boolean
  /**
   * The loading, failure and rate-limit chrome in the page language, sent only
   * where it differs from English; read directly, as the mount budget has no room.
   */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The bound view's grouping: the items are drawn under a header per group. */
  readonly groupBy?: RecordGroupBy
  /** The first page the server drew for this reader, shown until the first read answers. */
  readonly drawn?: FetchResult
  /** The body field (`itemTemplate.body`): named on each read, the server prepares `_listBody`. */
  readonly listBody?: string
  /** The classes of the box each prepared body is inserted in. */
  readonly listBodyClassName?: string
}

/** A grouped view's headers, fetched only by a list bound to one. */
const GroupedRecords = lazy(() => import('../parts/grouped-records'))

/** A fetched record with the text its formatted fields print, in the page's language. */
const withText = (record: Record<string, unknown>, inputs: ListRowInputs) =>
  withRecordTextFields(record, inputs.recordText, resolvePageLocale(), new Date())

/** What an item is drawn with: `inert` (never pressed) while it is the page the server drew. */
type ItemInputs = ListRowInputs & {
  readonly inert?: boolean
  readonly listBodyClassName?: string | undefined
}

/**
 * The list's rows, or its empty message. One handler on the list answers a
 * click or an Enter on any item (`inputs.onItemEvent`, from `onRowClick`).
 */
function renderRows(input: {
  readonly records: readonly Record<string, unknown>[]
  readonly emptyMessage: string | undefined
  readonly itemTemplate: ItemTemplate | undefined
  readonly inputs: ItemInputs
  readonly groupBy?: RecordGroupBy | undefined
  readonly uiStrings?: Readonly<Record<string, string>> | undefined
}): ReactElement | undefined {
  const { records, emptyMessage, itemTemplate, inputs, groupBy } = input
  if (records.length === 0 && emptyMessage) return renderEmptyList(emptyMessage, inputs.ariaLabel)
  if (itemTemplate === undefined) return undefined
  if (groupBy === undefined) return renderItems(records, itemTemplate, inputs)
  return (
    <Suspense fallback={null}>
      <GroupedRecords
        records={records}
        groupBy={groupBy}
        emptyLabel={input.uiStrings?.['list.noGroupValue'] ?? 'No value'}
        renderRecords={(group, value) => renderItems(group, itemTemplate, inputs, value)}
      />
    </Suspense>
  )
}

/** The items of the list — or of one of its groups, named on `data-group`. */
function renderItems(
  records: readonly Record<string, unknown>[],
  itemTemplate: ItemTemplate,
  inputs: ItemInputs,
  group?: string
): ReactElement {
  return (
    <ul
      data-slot="item-group"
      data-group={group}
      inert={inputs.inert === true}
      aria-label={inputs.ariaLabel}
      className={inputs.listClasses ?? computeListShellClasses()}
      onClick={inputs.onItemEvent}
      onKeyDown={inputs.onItemEvent}
    >
      {records.map((record, i) => {
        // A fetched record carries no text: attach how its formatted fields read.
        const row = renderItemTemplate(
          itemTemplate,
          withText(record, inputs),
          { key: `item-${i}`, separated: i < records.length - 1 },
          inputs
        ) as ReactElement<{ readonly children: readonly ReactNode[] }>
        // The row's body as the server prepared it: the records wire contract's `_listBody`.
        const { _listBody: body } = record
        return typeof body === 'string'
          ? cloneElement(
              row,
              {},
              ...row.props.children,
              <div
                className={inputs.listBodyClassName}
                // eslint-disable-next-line sovrium/require-sanitized-html, react-perf/jsx-no-new-object-as-prop -- prepared on the server by listBodyHtml: a rich-text value cleaned by sanitizeRichTextHTML's record profile, any other escaped; the browser never sanitises
                dangerouslySetInnerHTML={{ __html: body }}
              />
            )
          : row
      })}
    </ul>
  )
}

/**
 * list island — client-side data-bound list (CAP-1 system-source rows binding).
 *
 * Renders `listDisplay.itemTemplate` items from EITHER a DB table
 * (`dataSource.table` → `/api/tables/:t/records`) OR a named system read endpoint
 * (`dataSource.system` → the shared system-source fetch). A system source is a
 * READ source: the island offers NO create/edit/delete affordances and no saved
 * views — it renders items only. The `data-component="list"` marker lives on the
 * SSR host wrapper (single match); this island root never re-emits it.
 *
 * The "load more" control is offered only when the config asked for one, there
 * is something behind the page on screen, and the drawn rows have not reached
 * the cap (`maxItems`, which binds what is DRAWN as soon as the rows fill it):
 * on a full or capped list it would be a button that does nothing.
 */
export default function ListIsland({
  dataSource,
  itemTemplate,
  loadMore,
  emptyMessage,
  maxItems,
  hideWhenEmpty,
  onRowClick,
  publishes,
  uiStrings,
  groupBy,
  drawn: firstPage,
  listBody,
  ...rowInputs
}: ListIslandProps): ReactElement | null {
  const read = useListRecords(dataSource, firstPage, listBody)
  const { records, hasMore, isLoadingMore, loadMore: fetchMore, retry, total } = read
  const drawn = maxItems === undefined ? records : records.slice(0, maxItems)
  const onItemEvent = useListRowClick(onRowClick, drawn, dataSource?.table, publishes)
  const titleNode = listItemTitleLink(!read.showsDrawn && itemTemplate?.title && onRowClick)
  const currentOf = listItemCurrent(onRowClick)
  const paused = pausedStateOf(read, drawn.length)

  const status = renderListStatus({
    ...read,
    paused: paused !== undefined,
    dataSource,
    onRetry: retry,
    strings: uiStrings,
    hideWhenEmpty,
    drawnCount: drawn.length,
  })
  if (status !== undefined) return status

  const atCap = maxItems !== undefined && drawn.length >= maxItems

  return (
    <>
      <ReadingCue reading={read.reading} />
      {renderRows({
        records: drawn,
        emptyMessage,
        itemTemplate,
        inputs: { ...rowInputs, onItemEvent, inert: read.showsDrawn, titleNode, currentOf },
        groupBy,
        uiStrings,
      })}
      <ListContinuation
        mode={loadMore}
        hasMore={hasMore && !atCap}
        isLoading={isLoadingMore}
        loaded={drawn.length}
        total={total}
        onLoadMore={fetchMore}
        words={uiStrings}
        paused={paused}
      />
    </>
  )
}
