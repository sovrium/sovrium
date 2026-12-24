/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FILTER_BAR_ADD_CLASSES,
  FILTER_BAR_ADD_ROW_CLASSES,
  FILTER_BAR_ANCHOR_CLASSES,
  FILTER_BAR_COMBINE_CLASSES,
  FILTER_BAR_POPOVER_PLACEMENT_CLASSES,
  FILTER_BAR_REMOVE_CLASSES,
  FILTER_BAR_RESET_CLASSES,
  FILTER_BAR_ROW_GROUP_CLASSES,
  FILTER_BAR_ROW_LEAD_CLASSES,
  FILTER_BAR_ROWS_CLASSES,
  FILTER_BAR_ROWS_FOOTER_CLASSES,
  FILTER_BAR_ROWS_PANEL_WIDTH_CLASSES,
  FILTER_BAR_VALUE_CONTROL_CLASSES,
} from '@/presentation/design/filter-bar-default-classes'
import {
  kindOf,
  labelOf,
  operatorLabel,
  WITHIN_WINDOWS,
  withinLabel,
} from '@/presentation/design/filter-expression'
import { computePopoverContentClasses } from '../overlays/popover-default-classes'
import { placementAttributes, useInViewPlacement } from '../parts/in-view-placement'
import { AddGlyph } from './add-glyph'
import { operatorsOf } from './filter-rows'
import type { OfferedField, RowClasses, RowWords } from './condition-builder'
import type FilterRowsPanelOf from './filter-rows-panel'
import type { useFilterBarState } from './use-filter-bar-state'
import type { FilterBarField } from '@/presentation/design/filter-expression'
import type { ReactElement } from 'react'

/** The bar's own words in the page language, keyed `filterBar.*`; absent on an English page. */
type Strings = Readonly<Record<string, string>> | undefined

/** The bar's state, as `useFilterBarState` holds it. */
type BarState = ReturnType<typeof useFilterBarState>

/** The rows panel's component, once its chunk has loaded. */
type RowsPanel = typeof FilterRowsPanelOf

// The panel is its own chunk, outside the bar's: the bar draws its chips without
// it, and a bar nobody opens costs no rows code. It is fetched when the reader
// opens « Add filter », warmed as she points at it or focuses it; one fetch for
// every bar of the page.
let rowsPanelChunk: Promise<RowsPanel> | undefined
const loadRowsPanel = (): Promise<RowsPanel> => {
  rowsPanelChunk ??= import('./filter-rows-panel').then((chunk) => chunk.default)
  return rowsPanelChunk
}

/**
 * The rows panel once loaded, and `warm`, which asks for it: on pointing at or
 * focusing « Add filter », and on opening it. Nothing is fetched at mount.
 */
function useRowsPanel(): { readonly panel: RowsPanel | undefined; readonly warm: () => void } {
  const [panel, setPanel] = useState<RowsPanel | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const warm = useCallback(() => {
    void loadRowsPanel().then((loaded) => {
      if (alive.current) setPanel(() => loaded)
    })
  }, [])
  return { panel, warm }
}

// Without the popover's side slide: the panel is placed by the engine, not by a
// positioner, and grows from the edge facing its button (`--transform-origin`,
// set with its side), so that edge sits at its gap from the first frame. As wide
// as a row needs rather than the popover's own width, never wider than the screen.
const POPOVER_CLASSES = `${computePopoverContentClasses()
  .split(' ')
  .filter((token) => !token.includes(':slide-in-from-') && token !== 'w-72')
  .join(' ')} ${FILTER_BAR_ROWS_PANEL_WIDTH_CLASSES} ${FILTER_BAR_POPOVER_PLACEMENT_CLASSES}`

/**
 * The panel's classes, handed to its chunk so it shares no module with the
 * bar's own; its two buttons take the theme's `button` entry, as « Add filter »
 * does, when the server resolved one (`drawn`).
 */
const rowClassesOf = (drawn: Readonly<Record<string, string>> | undefined): RowClasses => ({
  rows: FILTER_BAR_ROWS_CLASSES,
  row: FILTER_BAR_ROW_GROUP_CLASSES,
  lead: FILTER_BAR_ROW_LEAD_CLASSES,
  combine: FILTER_BAR_COMBINE_CLASSES,
  control: FILTER_BAR_VALUE_CONTROL_CLASSES,
  remove: FILTER_BAR_REMOVE_CLASSES,
  addRow: drawn?.['addRow'] ?? FILTER_BAR_ADD_ROW_CLASSES,
  reset: drawn?.['reset'] ?? FILTER_BAR_RESET_CLASSES,
  footer: FILTER_BAR_ROWS_FOOTER_CLASSES,
})

/** One of the bar's words: the page language's, else English. */
const wordOf = (strings: Strings, key: string, english: string): string =>
  strings?.[`filterBar.${key}`] ?? english

/** The panel's words in the page language. */
const rowWordsOf = (strings: Strings): RowWords => ({
  condition: wordOf(strings, 'condition', 'Condition {n}'),
  field: wordOf(strings, 'field', 'Field'),
  operator: wordOf(strings, 'operator', 'Operator'),
  value: wordOf(strings, 'value', '{field} value'),
  removeCondition: wordOf(strings, 'removeCondition', 'Remove condition'),
  combine: wordOf(strings, 'combine', 'Combine conditions'),
  and: wordOf(strings, 'and', 'and'),
  or: wordOf(strings, 'or', 'or'),
  from: wordOf(strings, 'from', 'From'),
  to: wordOf(strings, 'to', 'To'),
  addCondition: wordOf(strings, 'addCondition', 'Add a condition'),
  reset: wordOf(strings, 'reset', 'Reset filters'),
})

/** The fields the server offers, each with its operators worded in the page language. */
const offeredFieldsOf = (
  fields: readonly FilterBarField[],
  strings: Strings
): readonly OfferedField[] =>
  fields.map((field) => {
    const kind = kindOf(field)
    return {
      name: field.name,
      label: labelOf(field, field.name),
      kind,
      ...(field.options === undefined ? {} : { options: field.options }),
      operators: operatorsOf(field).map((operator) => ({
        value: operator,
        label: operatorLabel(operator, kind, strings),
      })),
    }
  })

/** How many conditions apply, as the status line says it. */
const appliedText = (count: number, strings: Strings): string => {
  if (count === 0) return wordOf(strings, 'applied.none', 'No condition applied')
  if (count === 1) return wordOf(strings, 'applied.one', '1 condition applied')
  return wordOf(strings, 'applied.other', '{count} conditions applied').replace('{count}', () =>
    String(count)
  )
}

/** The panel's words, the offered fields and the `within` windows, in the page language. */
function usePanelWords(fields: readonly FilterBarField[], strings: Strings) {
  const words = useMemo(() => rowWordsOf(strings), [strings])
  const offered = useMemo(() => offeredFieldsOf(fields, strings), [fields, strings])
  const windows = useMemo(
    () =>
      Object.keys(WITHIN_WINDOWS).map((value) => ({ value, label: withinLabel(value, strings) })),
    [strings]
  )
  return { words, offered, windows }
}

/** The polite status line saying how many conditions apply. */
const AppliedStatus = ({ text }: { readonly text: string }): ReactElement => (
  <p
    role="status"
    aria-live="polite"
    className="sr-only"
  >
    {text}
  </p>
)

/** The popover holding the rows panel, placed in the window, with its status line. */
function RowsPopover({
  label,
  strings,
  fields,
  state,
  FilterRowsPanel,
  drawn,
}: {
  /** The rows panel, once its chunk has loaded. */
  readonly FilterRowsPanel: RowsPanel | undefined
  /** The panel buttons' classes, resolved by the server. */
  readonly drawn: Readonly<Record<string, string>> | undefined
  readonly label: string
  readonly strings: Strings
  readonly fields: readonly FilterBarField[]
  readonly state: BarState
}): ReactElement {
  const panel = useRef<HTMLDivElement>(null)
  const [drawnRows, setDrawnRows] = useState(0)
  const onDrawn = useCallback(() => setDrawnRows((count) => count + 1), [])
  const placement = useInViewPlacement(panel, drawnRows)
  const { words, offered, windows } = usePanelWords(fields, strings)
  const classes = useMemo(() => rowClassesOf(drawn), [drawn])
  return (
    <div
      ref={panel}
      {...placementAttributes(placement)}
      role="dialog"
      aria-label={label}
      data-slot="popover-content"
      data-open=""
      className={POPOVER_CLASSES}
    >
      {FilterRowsPanel !== undefined && (
        <FilterRowsPanel
          rows={state.rows}
          combinator={state.combinator}
          fields={offered}
          windows={windows}
          words={words}
          classes={classes}
          full={state.full}
          canReset={state.canReset}
          onChooseField={state.chooseField}
          onChooseOperator={state.chooseOperator}
          onCommitValue={state.commitValue}
          onRemoveRow={state.removeRow}
          onCombinator={state.chooseCombinator}
          onAddRow={state.addRow}
          onReset={state.reset}
          onDrawn={onDrawn}
        />
      )}
      <AppliedStatus text={appliedText(state.conditions.length, strings)} />
    </div>
  )
}

/**
 * The add control and the rows panel it opens, on the popover surface under
 * it. The popover is drawn in the bar rather than portalled, so the panel stays
 * inside the bar's own markup. It is kept inside the window, shifted left or
 * flipped above with the screen's gutter, wherever the button sits: a toolbar
 * can put it near a phone's right edge (WCAG 1.4.10). A polite status line in
 * the popover says how many conditions apply after each change.
 */
export function AddFilter({
  label,
  strings,
  fields,
  state,
  drawn,
}: {
  readonly label: string
  readonly strings: Strings
  readonly fields: readonly FilterBarField[]
  readonly state: BarState
  /** The bar's buttons' classes, resolved by the server. */
  readonly drawn?: Readonly<Record<string, string>> | undefined
}): ReactElement {
  const { panel: FilterRowsPanel, warm } = useRowsPanel()
  const { toggleOpen } = state
  const open = useCallback(() => {
    warm()
    toggleOpen()
  }, [warm, toggleOpen])
  return (
    <span className={FILTER_BAR_ANCHOR_CLASSES}>
      <button
        ref={state.addRef}
        type="button"
        onClick={open}
        onPointerEnter={warm}
        onFocus={warm}
        aria-haspopup="dialog"
        aria-expanded={state.open ? 'true' : 'false'}
        data-slot="button"
        data-variant="outline"
        data-size="sm"
        data-icon="inline-start"
        className={drawn?.['add'] ?? FILTER_BAR_ADD_CLASSES}
      >
        <AddGlyph />
        {label}
      </button>
      {state.open && (
        <RowsPopover
          FilterRowsPanel={FilterRowsPanel}
          drawn={drawn}
          label={label}
          strings={strings}
          fields={fields}
          state={state}
        />
      )}
    </span>
  )
}
