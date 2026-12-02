/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { withColumnDisplayFields } from './island-setup-helpers'
import { gridPagination } from './setup/row-cap'
import type { DataTableRowClickAction } from '../data-row-types'
import type { DataTableIslandProps } from './island-props'
import type {
  DataTableColumn,
  DataTableSelection,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'

/**
 * The data-table island's entry wiring: how its props map onto the setup and
 * paste-import hooks, and which bindings may write.
 */

/**
 * Platform-default (English) control labels. The SSR host normally supplies the
 * language-resolved strings; these only cover a host that mounts the island
 * without them.
 */
export const DEFAULT_SAVE_LABEL = 'Save'
export const DEFAULT_CANCEL_LABEL = 'Cancel'

/**
 * A system-source data-table is read-only: its rows come from a named read
 * endpoint (`dataSource.system`), not a declared DB table. This single
 * derivation drives every DB-table-only feature gate (writes / realtime / CSV
 * import) so the read-only posture is decided in ONE place rather than
 * scattered across the wiring.
 */
function isSystemSourceBinding(props: DataTableIslandProps): boolean {
  return props.dataSource.system !== undefined
}

/**
 * Whether the grid may write at all. A system source has no table to write to,
 * and a grid its author declared `readOnly` is a reading for every reader.
 * A view-bound grid reads through a projection of a table, and its writes go
 * to that table's records — gated by the reader's grants, as on any grid.
 */
export function isReadOnlyBinding(props: DataTableIslandProps): boolean {
  return isSystemSourceBinding(props) || props.readOnly === true
}

/**
 * Resolves the documented default of `ColumnSchema.editable` — "default: from
 * table permissions" — once, at the island boundary,
 * by stamping `editable: true` onto the columns entitled to it.
 *
 * Resolving here rather than at each point of use is what keeps double-click
 * editing and Tab navigation agreeing about which cells are editable: both read
 * the same `columnConfig`, so neither can derive a different answer.
 *
 * Only a column that declares NO `editable` is touched, which is the whole
 * resolution order:
 *
 *   1. explicit `false` — the author's opt-OUT, which survives a table granting
 *      `update`
 *   2. explicit `true`  — the author's opt-IN, which survives a table that does
 *      not
 *   3. otherwise the permission-derived default
 *   4. otherwise closed — every gate downstream tests `editable === true`, so an
 *      unresolved column cannot open an editor
 */
function withPermissionEditableDefault(
  columns: readonly DataTableColumn[] | undefined,
  permissionEditable: boolean
): readonly DataTableColumn[] | undefined {
  if (!columns || !permissionEditable) return columns
  return columns.map((col) =>
    'field' in col && col.editable === undefined ? { ...col, editable: true } : col
  )
}

/**
 * Whether this grid may take the permission-derived inline-edit default, and the
 * three states it deliberately falls closed on.
 *
 * A system source is read-only — there is no records table to write to —
 * mirroring the create affordance's own system-source gate.
 *
 * The other two mirror `rowIsClickable` in `data-row.tsx` verbatim
 * (`hasRowAction || selectionMode === 'single'`), because that is the exact
 * condition under which an editable cell STOPS a click from reaching its row
 * (rule R1). R1 is right for editability the author DECLARED: writing
 * `editable: true` beside `onRowClick` is knowingly accepting the trade. It is
 * wrong for editability merely DERIVED from a permission, where the author asked
 * for a clickable row and never asked for editing at all — swallowing that click
 * would break row-click navigation and single-row
 * selection on every grid whose table grants `update`.
 * A declared `editable` still wins either way; only the DEFAULT yields.
 */
function permissionEditableAllowed(props: DataTableIslandProps): boolean {
  return (
    props.canUpdate === true &&
    !isReadOnlyBinding(props) &&
    props.onRowClick === undefined &&
    props.selection?.mode !== 'single'
  )
}

/**
 * The selection the grid draws checkboxes for. A multi-select grid draws them
 * only when its checked rows can be acted on: a declared bulk action, the
 * built-in Delete, the built-in Export selected, or a selection published to
 * another component. A checkbox nothing can use is chrome. A declared
 * `showCheckboxes` decides either way.
 */
function gridSelection(props: DataTableIslandProps): DataTableSelection | undefined {
  const { selection } = props
  if (selection?.mode !== 'multiple' || selection.showCheckboxes !== undefined) return selection
  return { ...selection, showCheckboxes: checkedRowsAct(props) }
}

/**
 * Can the checked rows be acted on? Export selected is offered on every
 * multi-select grid not bound to a view, and the built-in Delete only ever
 * there too, so a grid not bound to a view always can; a view-bound grid can
 * through a declared bulk action or a published selection.
 */
function checkedRowsAct(props: DataTableIslandProps): boolean {
  return (
    props.isViewBound !== true ||
    (props.bulkActions?.length ?? 0) > 0 ||
    props.publishes !== undefined
  )
}

/** Maps island props to the parameter bag {@link useDataTableIslandSetup} expects. */
export function toSetupParams(props: DataTableIslandProps) {
  return {
    dataSource: props.dataSource,
    columnConfig: withPermissionEditableDefault(props.columns, permissionEditableAllowed(props)),
    isViewBound: props.isViewBound === true,
    hasViewSwitcher: props.viewSwitcher !== undefined,
    listedDefaultView: props.viewSwitcher?.defaultView,
    plannedRead: props.plannedRead,
    paginationConfig: gridPagination(props.pagination, props.dataSource),
    selectionConfig: gridSelection(props),
    publishesSelection: props.publishes !== undefined,
    initialRowHeight: props.rowHeight ?? 'short',
    searchSourceId: props.searchSourceId,
    tableFields: props.tableFields,
    tracksReading: props.tracksReading === true,
    fieldMeta: props.fieldMeta,
    groupByConfig: props.groupBy,
    summaryConfig: props.summary,
    showRowNumbers: props.showRowNumbers,
    inlineExpand: props.rowExpandInline !== undefined,
    bordered: props.bordered ?? false,
    autoSaveConfig: props.autoSave,
    saveLabel: props.saveLabel ?? DEFAULT_SAVE_LABEL,
    cancelLabel: props.cancelLabel ?? DEFAULT_CANCEL_LABEL,
    rowActionsDisplay: props.rowActions?.display ?? 'inline',
    uiStrings: props.uiStrings,
    viewState: props.viewState,
  }
}

/** Maps island props to the parameter bag {@link usePasteImport} expects. */
export function toPasteParams(
  props: DataTableIslandProps,
  containerRef: React.RefObject<HTMLDivElement | null>,
  onImported: () => void,
  readOnly: boolean
) {
  return {
    containerRef,
    // System-source grids have no DB table to write to — `table` is absent.
    tableName: props.dataSource.table ?? '',
    tableFields: props.tableFields ?? [],
    fieldMeta: props.fieldMeta,
    onImported,
    enabled: !readOnly,
  }
}

/** A `seek` row click, or `undefined` when it names no player or no moment. */
function toSeekRowClick(
  action: NonNullable<DataTableIslandProps['onRowClick']>
): DataTableRowClickAction | undefined {
  if (typeof action.target !== 'string' || action.time === undefined) return undefined
  return {
    type: 'seek',
    target: action.target,
    time: action.time,
    ...(action.play === false && { play: false }),
  }
}

/**
 * Narrow the schema-level `onRowClick` (any action variant) down to the
 * shapes the data-table row-click handler consumes:
 *
 * - `navigate` — `{ type: 'navigate', path: <string>, openInNewTab? }`
 * - `openSheet` — `{ action: 'openSheet', component: <drawer-id> }`
 *   discriminated by `action` (not `type`) per the OpenDrawerActionSchema.
 * - `seek` — `{ type: 'seek', target, time, play? }`, moving a player on the page.
 *
 * Returns `undefined` for unknown / unsupported variants so the row-click
 * handler remains a no-op rather than crashing on a malformed payload.
 */
export function resolveRowClickAction(
  action: DataTableIslandProps['onRowClick']
): DataTableRowClickAction | undefined {
  if (!action) return undefined
  if (action.type === 'navigate' && typeof action.path === 'string') {
    return action.openInNewTab === true
      ? { type: 'navigate', path: action.path, openInNewTab: true }
      : { type: 'navigate', path: action.path }
  }
  if (action.action === 'openSheet' && typeof action.component === 'string') {
    return { type: 'openSheet', component: action.component }
  }
  return action.type === 'seek' ? toSeekRowClick(action) : undefined
}

/**
 * The island's props with each column's `displayField` merged into `fieldMeta`.
 *
 * Done once, at the entry, so every consumer of `fieldMeta` — the picker,
 * paste-import, the cells — reads the same field meta. Merged
 * into one place rather than re-derived per consumer, which is how two of them
 * would come to search a relationship on different columns.
 */
export function useColumnDisplayFieldMeta(props: DataTableIslandProps): DataTableIslandProps {
  const { fieldMeta: declared, columns } = props
  const fieldMeta = useMemo(() => withColumnDisplayFields(declared, columns), [declared, columns])
  return useMemo(
    () => (fieldMeta === declared ? props : { ...props, fieldMeta }),
    [props, fieldMeta, declared]
  )
}
