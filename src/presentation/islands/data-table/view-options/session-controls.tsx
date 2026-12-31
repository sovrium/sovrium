/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { type ReactElement } from 'react'
import { buttonSlotAttributes } from '@/presentation/design/button-default-classes'
import { computeTablePagerButtonClasses } from '@/presentation/design/table-default-classes'
import {
  computeMenuItemClasses,
  computeMenuSeparatorClasses,
} from '../../overlays/menu-default-classes'
import { useGridString } from '../island/grid-strings'
import { BarMenu, SubMenu, ViewMenu, type MenuShell } from './view-menu-shells'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { DataTableInstance } from '../island/table-features'
import type { SessionGrouping } from '../island/use-ui-state'
import type { GridRowHeight } from '@/presentation/design/table-body-default-classes'

/**
 * The reader's session controls — Group by (and Sort by, for rows read as
 * items), Hide fields and Row height — in the
 * right half of the grid's bottom bar, or gathered into one `View` menu (in the
 * toolbar, `viewOptions: toolbar`, and in a phone's bottom bar). A signed-in
 * reader's choices are kept for her next visit (`use-kept-view-state.ts`), and
 * Reset view, last, returns the grid to its author's arrangement while hers
 * differs from it; a visitor's last for the visit.
 */

/** The field types a reader may group a grid by: one value per row, few distinct ones. */
const GROUPABLE_TYPES: ReadonlySet<string> = new Set([
  'single-select',
  'status',
  'checkbox',
  'single-line-text',
  'user',
  'date',
])

const ROW_HEIGHTS: readonly GridRowHeight[] = ['short', 'medium', 'tall', 'extra-tall']

/** The check a chosen row shows, lucide's `check`. */
const CHECK = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4"
  >
    <path d="M20 6 9 17l-5-5" />
  </svg>
)

const OPTION_ITEM = `${computeMenuItemClasses()} pr-8`
const RESET_BUTTON = computeTablePagerButtonClasses({ variant: 'ghost' })
const INDICATOR = 'pointer-events-none absolute right-2 flex size-4 items-center justify-center'

/** One field column the controls can name: its field, its heading, its column. */
interface FieldColumnEntry {
  readonly field: string
  readonly label: string
  readonly column: ReturnType<DataTableInstance['getAllLeafColumns']>[number]
}

/** The grid's field columns, in their order, each with the heading it is drawn under. */
function fieldColumnsOf(table: DataTableInstance): readonly FieldColumnEntry[] {
  return table.getAllLeafColumns().flatMap((column) => {
    const field = column.columnDef.meta?.field
    if (field === undefined) return []
    const { header } = column.columnDef
    return [{ field, label: typeof header === 'string' ? header : field, column }]
  })
}

/** One radio row of a bar menu. */
function RadioRow({ value, label }: { readonly value: string; readonly label: string }) {
  return (
    <Menu.RadioItem
      value={value}
      closeOnClick
      className={OPTION_ITEM}
    >
      {label}
      <Menu.RadioItemIndicator className={INDICATOR}>{CHECK}</Menu.RadioItemIndicator>
    </Menu.RadioItem>
  )
}

/** Group by: None, then every groupable column the grid draws. */
function GroupByMenu(props: {
  readonly columns: readonly FieldColumnEntry[]
  readonly fieldMeta?: FieldMetaMap
  readonly current?: string
  readonly onGroup: (grouping: SessionGrouping) => void
  readonly Shell: MenuShell
}) {
  const label = useGridString('datatable.groupBy', 'Group by')
  const none = useGridString('datatable.groupNone', 'None')
  const groupable = props.columns.filter((entry) =>
    GROUPABLE_TYPES.has(props.fieldMeta?.[entry.field]?.type ?? '')
  )
  if (groupable.length === 0) return undefined
  const { Shell } = props
  return (
    <Shell label={label}>
      <Menu.RadioGroup
        value={props.current ?? ''}
        onValueChange={(next: string) => props.onGroup(next === '' ? {} : { field: next })}
      >
        <RadioRow
          value=""
          label={none}
        />
        {groupable.map((entry) => (
          <RadioRow
            key={entry.field}
            value={entry.field}
            label={entry.label}
          />
        ))}
      </Menu.RadioGroup>
    </Shell>
  )
}

/**
 * Sort by, for rows read as items, which draw no header to press: one radio row
 * per column the grid lets the reader sort, then the direction. Choosing a
 * column keeps the direction in force; choosing a direction with no column
 * sorted yet sorts by the first one.
 */
function SortByMenu({
  columns,
  Shell,
}: {
  readonly columns: readonly FieldColumnEntry[]
  readonly Shell: MenuShell
}) {
  const label = useGridString('datatable.sortBy', 'Sort by')
  const ascending = useGridString('datatable.sort.ascending', 'Ascending')
  const descending = useGridString('datatable.sort.descending', 'Descending')
  const sortable = columns.filter((entry) => entry.column.getCanSort())
  const [first] = sortable
  if (first === undefined) return undefined
  const sorted = sortable.find((entry) => entry.column.getIsSorted() !== false)
  const descends = sorted?.column.getIsSorted() === 'desc'
  return (
    <Shell label={label}>
      <Menu.RadioGroup
        value={sorted?.field ?? ''}
        onValueChange={(next: string) =>
          sortable.find((entry) => entry.field === next)?.column.toggleSorting(descends, false)
        }
      >
        {sortable.map((entry) => (
          <RadioRow
            key={entry.field}
            value={entry.field}
            label={entry.label}
          />
        ))}
      </Menu.RadioGroup>
      <Menu.Separator
        data-slot="dropdown-menu-separator"
        className={computeMenuSeparatorClasses()}
      />
      <Menu.RadioGroup
        value={sorted === undefined ? '' : descends ? 'desc' : 'asc'}
        onValueChange={(next: string) =>
          (sorted ?? first).column.toggleSorting(next === 'desc', false)
        }
      >
        <RadioRow
          value="asc"
          label={ascending}
        />
        <RadioRow
          value="desc"
          label={descending}
        />
      </Menu.RadioGroup>
    </Shell>
  )
}

/** Hide fields: one checkbox per column; at least one column always stays. */
function HideFieldsMenu({
  columns,
  Shell,
}: {
  readonly columns: readonly FieldColumnEntry[]
  readonly Shell: MenuShell
}) {
  const label = useGridString('datatable.hideFields', 'Hide fields')
  const shown = columns.filter((entry) => entry.column.getIsVisible()).length
  return (
    <Shell label={label}>
      {columns.map((entry) => {
        const visible = entry.column.getIsVisible()
        return (
          <Menu.CheckboxItem
            key={entry.field}
            checked={visible}
            closeOnClick={false}
            disabled={visible && shown === 1}
            onCheckedChange={(checked) => entry.column.toggleVisibility(checked)}
            className={OPTION_ITEM}
          >
            {entry.label}
            <Menu.CheckboxItemIndicator className={INDICATOR}>{CHECK}</Menu.CheckboxItemIndicator>
          </Menu.CheckboxItem>
        )
      })}
    </Shell>
  )
}

/** Row height: the three an author may declare, and Extra tall for the visit. */
function RowHeightMenu(props: {
  readonly current: string
  readonly onRowHeight: (height: GridRowHeight) => void
  readonly Shell: MenuShell
}) {
  const { Shell } = props
  const label = useGridString('datatable.rowHeight', 'Row height')
  const names: Readonly<Record<GridRowHeight, string>> = {
    short: useGridString('datatable.rowHeight.short', 'Short'),
    medium: useGridString('datatable.rowHeight.medium', 'Medium'),
    tall: useGridString('datatable.rowHeight.tall', 'Tall'),
    'extra-tall': useGridString('datatable.rowHeight.extraTall', 'Extra tall'),
  }
  return (
    <Shell label={label}>
      <Menu.RadioGroup
        value={props.current}
        onValueChange={(next: string) => props.onRowHeight(next as GridRowHeight)}
      >
        {ROW_HEIGHTS.map((height) => (
          <RadioRow
            key={height}
            value={height}
            label={names[height]}
          />
        ))}
      </Menu.RadioGroup>
    </Shell>
  )
}

/** What the session controls read and write. */
export interface SessionControlsProps {
  readonly table: DataTableInstance
  readonly fieldMeta?: FieldMetaMap
  /** The field the grid is grouped by right now, configured or picked. */
  readonly groupedBy?: string
  readonly onGroup: (grouping: SessionGrouping) => void
  readonly rowHeight: string
  /** Absent on a grid that declares its `rowHeight`: no Row height control then. */
  readonly onRowHeight?: (height: GridRowHeight) => void
  /** The rows read as items, which carry no headers: Sort by is offered beside Group by. */
  readonly offersSort?: boolean
  /** A signed-in reader's arrangement differs from the author's: Reset view returns it. */
  readonly onResetView?: () => void
}

/** Reset view: a button at the end of the bar, or the last item of the View menu. */
function ResetView({
  frame,
  onReset,
}: {
  readonly frame: 'bar' | 'view'
  readonly onReset: () => void
}): ReactElement {
  const label = useGridString('datatable.resetView', 'Reset view')
  return frame === 'view' ? (
    <Menu.Item
      onClick={onReset}
      className={computeMenuItemClasses()}
    >
      {label}
    </Menu.Item>
  ) : (
    <button
      {...buttonSlotAttributes('sm')}
      type="button"
      onClick={onReset}
      className={RESET_BUTTON}
    >
      {label}
    </button>
  )
}

/** The three option menus, in the bottom bar's order, each drawn in `Shell`. */
function OptionMenus({
  props,
  Shell,
}: {
  readonly props: SessionControlsProps
  readonly Shell: MenuShell
}): ReactElement {
  const columns = fieldColumnsOf(props.table)
  return (
    <>
      <GroupByMenu
        columns={columns}
        {...(props.fieldMeta !== undefined && { fieldMeta: props.fieldMeta })}
        {...(props.groupedBy !== undefined && { current: props.groupedBy })}
        onGroup={props.onGroup}
        Shell={Shell}
      />
      {props.offersSort === true && (
        <SortByMenu
          columns={columns}
          Shell={Shell}
        />
      )}
      {columns.length > 0 && (
        <HideFieldsMenu
          columns={columns}
          Shell={Shell}
        />
      )}
      {props.onRowHeight !== undefined && (
        <RowHeightMenu
          current={props.rowHeight}
          onRowHeight={props.onRowHeight}
          Shell={Shell}
        />
      )}
    </>
  )
}

/**
 * Group by · Hide fields · Row height. `bar` draws them as three menus — the
 * bottom bar's right half, before the pager; `view` gathers them into one
 * `View` menu opening toward `side`.
 */
export function SessionControls(
  props: SessionControlsProps & {
    readonly frame?: 'bar' | 'view'
    readonly side?: 'top' | 'bottom'
  }
): ReactElement {
  const view = useGridString('datatable.viewOptions', 'View')
  return (
    <div
      data-slot="data-table-session-controls"
      className="flex items-center gap-1"
    >
      {props.frame === 'view' ? (
        <ViewMenu
          label={view}
          side={props.side ?? 'top'}
        >
          <OptionMenus
            props={props}
            Shell={SubMenu}
          />
          {props.onResetView !== undefined && (
            <ResetView
              frame="view"
              onReset={props.onResetView}
            />
          )}
        </ViewMenu>
      ) : (
        <>
          <OptionMenus
            props={props}
            Shell={BarMenu}
          />
          {props.onResetView !== undefined && (
            <ResetView
              frame="bar"
              onReset={props.onResetView}
            />
          )}
        </>
      )}
    </div>
  )
}
