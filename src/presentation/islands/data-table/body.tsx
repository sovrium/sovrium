/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Fragment, useState, type ReactElement } from 'react'
import {
  computeTableBodyClasses,
  computeTableCompactEmptyStateClasses,
  computeTableEmptyStateClasses,
} from '@/presentation/design/table-default-classes'
import { AddRow, type AddRowConfig } from './add-row'
import { DataRow, type DataRowContext } from './data-row'
import { EmptyCopy, FirstRecordButton } from './empty-copy'
import { GroupedTableBodyRows } from './group-body'
import { InlineExpansionRow } from './inline-expand/inline-expand-row'
import { VISIBLE_WIDTH_VAR } from './island/scroll-edges'
import { rowIdOf } from './row-identity'
import { SkeletonRows } from './skeleton-rows'
import type { TableBodyRowsProps } from './body-rows-props'

/**
 * An empty or no-match message spans every column, so on a narrow screen whose
 * columns overflow it would centre itself across the whole scroll width and
 * run under the clipped edge. Held at the region's start and to its visible
 * width (minus the cell's own padding), it wraps where the reader can see it.
 * Before the region has been measured the width reads unset, and the message
 * spans the cell as it always did.
 */
const HELD_TO_VIEW = {
  position: 'sticky',
  insetInlineStart: 0,
  maxWidth: `calc(var(${VISIBLE_WIDTH_VAR}) - 1rem)`,
} as const

/**
 * The body of an empty grid: its message, and the trailing add-row, which
 * exists on an EMPTY table too: it is how the first record gets in without
 * opening a dialog. An empty, un-narrowed grid whose reader may create also
 * names that step under its message, a button that opens the same row.
 */
function EmptyTableBody({
  columnCount,
  compact,
  message,
  guided,
  addRow,
}: {
  readonly columnCount: number
  readonly compact: boolean
  readonly message: string
  readonly guided: boolean
  readonly addRow?: AddRowConfig
}): ReactElement {
  const [openRequest, setOpenRequest] = useState(0)
  return (
    <tbody
      data-slot="table-body"
      className={computeTableBodyClasses()}
    >
      <tr data-slot="table-row">
        <td
          data-slot="table-cell"
          colSpan={columnCount}
          className={
            compact ? computeTableCompactEmptyStateClasses() : computeTableEmptyStateClasses()
          }
        >
          <div style={HELD_TO_VIEW}>
            {addRow && guided ? (
              // Its own box, so the message stays a text of its own beside the button.
              <div>
                <EmptyCopy
                  message={message}
                  guided={guided}
                />
              </div>
            ) : (
              <EmptyCopy
                message={message}
                guided={guided}
              />
            )}
            {addRow && guided && (
              <FirstRecordButton onOpen={() => setOpenRequest((count) => count + 1)} />
            )}
          </div>
        </td>
      </tr>
      {addRow && (
        <AddRow
          config={addRow}
          openRequest={openRequest}
        />
      )}
    </tbody>
  )
}

/**
 * Renders the table body: loading skeletons, data rows, or empty state.
 *
 * Row-click `path` interpolation: `$record.<field>` tokens in the configured
 * path are substituted against the clicked row's data via the shared
 * `substituteRecordVars` helper (unknown / null fields collapse to an empty
 * string so a misconfigured path is still navigable rather than silently
 * retaining the literal `$record.id` token).
 */
export function TableBodyRows({
  rows,
  allColumns,
  isLoading,
  loadingMore,
  cellClass,
  borderClass,
  striped,
  emptyMessage,
  noMatchMessage,
  globalFilter,
  narrowed = false,
  selectionMode,
  gridRole,
  navigable,
  cursorRowId,
  cursorColumnId,
  cursorPlaced,
  range,
  fillPreview,
  onFillDragStart,
  onFillDown,
  canFillFrom,
  editingCell,
  fieldMeta,
  tableName,
  autoSave,
  inlineSaveStatus,
  onRowClickAction,
  onCellDoubleClick,
  onEditSave,
  onEditCancel,
  onCellCommit,
  frozenOffsets,
  rowColorField,
  rowColorFieldColors,
  collapsedGroups,
  onToggleGroupCollapsed,
  groupBy,
  groupCounts,
  groupSummary,
  addRow,
  compactEmpty = false,
}: TableBodyRowsProps): ReactElement {
  if (isLoading) {
    return (
      <SkeletonRows
        allColumns={allColumns}
        cellClass={cellClass}
      />
    )
  }

  if (rows.length === 0) {
    // No-match status: a search reduced the grid to zero rows. Render the
    // query-echoing `noMatchMessage` in an `aria-live` `role="status"` region
    // (the correct, dynamic use of a polite live region — the result of typing
    // is announced), DISTINCT from the zero-record empty state. A `{query}`
    // token echoes the active search string.
    //
    // An ACTIVE SEARCH or a NARROWED read is the whole test, deliberately: both
    // run server-side, so a term or a filter that matches nothing comes back as
    // an empty page and the loaded rows can no longer witness whether the
    // underlying dataset has records. Of the two messages, only "nothing
    // matched" is provably true in that state — claiming "there is nothing here
    // yet" would assert something this grid never asked the server. When
    // nothing narrowed the read (or no
    // `noMatchMessage` is configured), the plain `emptyMessage` cell stands — no
    // `role="status"`, fully backward compatible.
    //
    // A message that echoes `{query}` is about a search, so a read narrowed by
    // a control alone keeps the empty message rather than echo nothing.
    const query = globalFilter ?? ''
    const searched = query.trim().length > 0
    const filtered = narrowed && noMatchMessage?.includes('{query}') === false
    if ((searched || filtered) && noMatchMessage !== undefined) {
      const resolved = noMatchMessage.replace(/\{query\}/g, query)
      return (
        <tbody
          data-slot="table-body"
          className={computeTableBodyClasses()}
        >
          <tr data-slot="table-row">
            <td
              data-slot="table-cell"
              colSpan={allColumns.length}
              className={computeTableEmptyStateClasses()}
            >
              <div
                role="status"
                aria-live="polite"
                style={HELD_TO_VIEW}
              >
                {resolved}
              </div>
            </td>
          </tr>
          {addRow && <AddRow config={addRow} />}
        </tbody>
      )
    }
    return (
      <EmptyTableBody
        columnCount={allColumns.length}
        compact={compactEmpty}
        message={emptyMessage}
        guided={!searched && !narrowed}
        {...(addRow && { addRow })}
      />
    )
  }

  // Assembled ONCE and shared by both rendering strategies. Grouping is a
  // rendering strategy, not a feature switch: the grouped branch used to get a
  // hand-picked subset of these and silently lost inline editing and the row
  // action as a result.
  const ctx: DataRowContext = {
    cellClass,
    borderClass,
    striped,
    selectionMode,
    gridRole,
    navigable,
    cursorRowId,
    cursorColumnId,
    cursorPlaced,
    range,
    fillPreview,
    onFillDragStart,
    onFillDown,
    canFillFrom,
    editingCell,
    fieldMeta,
    tableName,
    autoSave,
    inlineSaveStatus,
    onRowClickAction,
    onCellDoubleClick,
    onEditSave,
    onEditCancel,
    onCellCommit,
    frozenOffsets,
    rowColorField,
    rowColorFieldColors,
  }

  // A declared (or runtime-selected) `groupBy` switches the rendering strategy.
  if (groupBy) {
    return (
      <GroupedTableBodyRows
        rows={rows}
        groupBy={groupBy}
        allColumns={allColumns}
        borderClass={borderClass}
        ctx={ctx}
        // eslint-disable-next-line react-perf/jsx-no-new-array-as-prop -- `collapsedGroups ?? []` returns the prop ref unchanged when defined; the empty-fallback path only fires when no group has been collapsed yet
        collapsedGroups={collapsedGroups ?? []}
        {...(onToggleGroupCollapsed && { onToggleGroupCollapsed })}
        {...(groupCounts && { groupCounts })}
        {...(fieldMeta && { fieldMeta })}
        {...(groupSummary && { groupSummary })}
        {...(addRow && { addRow })}
      />
    )
  }

  // Keyed by RECORD identity, not by `row.id`.
  //
  // No `getRowId` is configured, so TanStack's `row.id` is the row's
  // INDEX — and React reconciles by key. A re-read that returns the same
  // records in a different order (the records API moves a just-updated
  // row, so any inline edit does exactly this) therefore left every `<tr>`
  // and `<td>` node where it was and rewrote its CONTENTS. Anything
  // attached to a node rather than to a record went with the position
  // instead of the record: focus most visibly — the cell cursor ended up
  // one row from where it was put — but an open editor the same way.
  // Keying by the record makes React MOVE the node, so the cursor stays
  // on the record the reader was working on.
  return (
    <tbody
      data-slot="table-body"
      className={computeTableBodyClasses()}
      {...(loadingMore === true && { 'aria-busy': true })}
    >
      {rows.map((row, rowIndex) => (
        <Fragment key={rowIdOf(row)}>
          <DataRow
            row={row}
            rowIndex={rowIndex}
            ctx={ctx}
          />
          <InlineExpansionRow row={row} />
        </Fragment>
      ))}
      {addRow && <AddRow config={addRow} />}
    </tbody>
  )
}
