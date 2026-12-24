/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { DrawnGrid } from '@/presentation/design/drawn-grid'
import { RowMarksProvider } from '../account-sessions'
import { ActionIconsContext } from '../action-icons-context'
import { usePasteImport } from '../paste-preview/use-paste-import'
import { PlacedViewSwitcher } from '../view-options/toolbar-view-options'
import { useViewLayout } from '../view-options/view-layout'
import { useAddressedOpeningList } from './addressed-opening-list'
import {
  isReadOnlyBinding,
  resolveRowClickAction,
  toPasteParams,
  toSetupParams,
  useColumnDisplayFieldMeta,
} from './entry-wiring'
import { useGridCaption } from './grid-caption'
import { GridScope } from './grid-scope'
import { GridStringsContext, type GridStrings } from './grid-strings'
import { usePhoneRowOpen, useReadsAsItems } from './phone-row-open'
import { ReadErrorNotice, UpdatingPaused } from './read-error-notice'
import { readFailureWiring } from './read-failure-wiring'
import { useClipboardCopy } from './use-clipboard-copy'
import { useDataTableIslandSetup } from './use-island-setup'
import { usePublishedSelection } from './use-published-selection'
import { DataTableView } from './view/data-table-view'
import { toDataTableViewProps } from './view-wiring'
import type { DataTableIslandProps } from './island-props'
import type { ReactElement, ReactNode } from 'react'

/** The provider value of a grid whose host sent no strings: every control keeps its English. */
const NO_UI_STRINGS: GridStrings = {}

/**
 * The grid's strings, with the pager's range replaced by the endpoint's own
 * sentence for the result when it sends one (`35 runs · 3 failed`), and the
 * page readout shortened to `1 / 2` on a phone to make room for it.
 */
function useGridStrings(strings: GridStrings | undefined, summary: string | undefined) {
  return useMemo(
    () =>
      summary === undefined
        ? (strings ?? NO_UI_STRINGS)
        : {
            ...strings,
            'datatable.pagination.range': summary,
            // A grid that does not page counts its rows in the same phrase.
            'sharedFilter.resultCount': summary,
            'sharedFilter.resultCountOne': summary,
            'datatable.pagination.rows': summary,
            'datatable.pagination.rowsOne': summary,
            // The sentence takes the width a phone's `Page 1 of 2` had.
            'datatable.pagination.pageShort': '{page} / {count}',
          },
    [strings, summary]
  )
}

/**
 * The label a refused sort's column is named by: the declared column label,
 * else the field's own label, else its name.
 */
function columnLabelOf(props: DataTableIslandProps, id: string | undefined): string | undefined {
  if (id === undefined) return undefined
  const declared = props.columns?.find((column) => 'field' in column && column.field === id)
  const label = declared !== undefined && 'label' in declared ? declared.label : undefined
  return label ?? props.fieldMeta?.[id]?.label ?? id
}

/**
 * The grid's read notice: the failure the reader has not acted on, else the
 * quiet "Updating paused" mark while a read the instance answered busy waits.
 */
function ReadNotice({
  props,
  setup,
  clear,
}: {
  readonly props: DataTableIslandProps
  readonly setup: ReturnType<typeof useDataTableIslandSetup>
  readonly clear: ReturnType<typeof readFailureWiring>['clear']
}): ReactElement | null {
  if (setup.readError === undefined) return setup.paused ? <UpdatingPaused /> : null
  return (
    <ReadErrorNotice
      error={setup.readError}
      onRetry={setup.retryRead}
      sortColumnLabel={columnLabelOf(props, setup.refusedSortColumn)}
      named={props.tableReadFailure}
      {...clear}
    />
  )
}

/**
 * What sits above the grid: the read-failure notice and the view switcher.
 *
 * A failed read is TOLD, not enacted. This used to `return <ErrorBanner/>` in
 * place of the whole component, so one refused sort took the rows and the
 * headers with it — and since the sort lived in React state rather than the
 * URL, the header that would have toggled it back off was gone too, leaving a
 * page reload as the only way out. The notice now sits ABOVE the grid: the
 * operator keeps the last page the server actually served, and keeps every
 * control they need to try something else.
 */
function GridHeader({
  props,
  setup,
  clear,
  applyViewLayout,
}: {
  readonly props: DataTableIslandProps
  readonly setup: ReturnType<typeof useDataTableIslandSetup>
  readonly clear: ReturnType<typeof readFailureWiring>['clear']
  readonly applyViewLayout: ReturnType<typeof useViewLayout>
}): ReactElement {
  const tableName = props.dataSource.table ?? ''
  const configuredView = props.isViewBound === true ? props.dataSource.view : undefined
  return (
    <>
      <ReadNotice
        props={props}
        setup={setup}
        clear={clear}
      />
      {props.viewSwitcher !== undefined && tableName !== '' && (
        <PlacedViewSwitcher
          inToolbar={props.viewOptions === 'toolbar'}
          channel={props.dataSource.bindTo ?? props.dataSource.system?.bindTo}
          table={tableName}
          allLabel={props.viewSwitcher.allLabel}
          {...(configuredView !== undefined && { configuredView })}
          sessionView={setup.ui.view}
          onSelect={setup.ui.setView}
          onLayout={applyViewLayout}
          inAddress={props.publishes?.url === true}
        />
      )}
    </>
  )
}

/**
 * The data-table island: a thin coordinator of the setup, clipboard, paste,
 * view-layout and selection hooks. Its view's whole prop bag is built by
 * {@link toDataTableViewProps}.
 */
/** A grid whose actions name no icon. */
const NO_ICONS: Readonly<Record<string, unknown>> = {}

/** The grid's words and the geometry of its actions' icons, for every part below. */
function GridProviders({
  strings,
  icons,
  children,
}: {
  readonly strings: GridStrings
  readonly icons: Readonly<Record<string, unknown>> | undefined
  readonly children: ReactNode
}) {
  return (
    <GridStringsContext.Provider value={strings}>
      <ActionIconsContext.Provider value={icons ?? NO_ICONS}>
        {children}
      </ActionIconsContext.Provider>
    </GridStringsContext.Provider>
  )
}

export default function DataTableIsland(islandProps: DataTableIslandProps) {
  // On a phone a row opens like its Open action, and the action column is dropped.
  const props = usePhoneRowOpen(useColumnDisplayFieldMeta(islandProps))
  const isReadOnly = isReadOnlyBinding(props)
  const setup = useDataTableIslandSetup(toSetupParams(props))
  const gridStrings = useGridStrings(props.uiStrings, setup.resultSummary)
  const caption = useGridCaption(props.caption)
  // Clipboard + paste-import (cell/row selection, Ctrl/Cmd+C / +V); paste-import targets
  // a DB table, so for a system source (no records table to write to) it is gated OFF.
  const gridRef = useClipboardCopy()
  const paste = usePasteImport(toPasteParams(props, gridRef, isReadOnly))
  const applyViewLayout = useViewLayout(setup.table, setup.ui, props.columns)
  usePublishedSelection(props.publishes, setup.table, setup.rowSelection)
  useAddressedOpeningList(gridRef, props.onRowClick, setup.table.getRowModel().rows)

  const searching = setup.searchQuery.trim() !== ''
  const failure = readFailureWiring({
    error: setup.readError,
    isError: setup.isError,
    rowCount: setup.table.getRowModel().rows.length,
    total: setup.totalRecords,
    channel: props.dataSource.bindTo,
    searching,
    clearReadError: setup.clearReadError,
  })
  // Until its own read answers, the grid shows the page the server drew, text only
  // (`design/drawn-grid.tsx`); a grid read as items draws its own loading list.
  const items = useReadsAsItems(props.phoneLayout)
  if (props.drawn !== undefined && setup.isLoading && !items) return <DrawnGrid {...props.drawn} />
  const viewProps = toDataTableViewProps({
    props,
    setup,
    failure,
    readOnly: isReadOnly,
    searching,
    containerRef: gridRef,
    onRowClickAction: resolveRowClickAction(props.onRowClick),
  })

  return (
    <GridProviders {...{ strings: gridStrings, icons: props.actionIcons }}>
      {paste.dialog}
      {paste.toast}
      <GridHeader
        props={props}
        setup={setup}
        clear={failure.clear}
        applyViewLayout={applyViewLayout}
      />
      <RowMarksProvider
        endpoint={props.dataSource.system?.endpoint}
        tracksReading={props.tracksReading === true}
      >
        <GridScope {...{ caption, queryKey: setup.queryKey }}>
          <DataTableView {...viewProps} />
        </GridScope>
      </RowMarksProvider>
    </GridProviders>
  )
}
