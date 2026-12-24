/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef } from 'react'
import { FilterRow } from './condition-builder'
import type {
  OfferedField,
  OfferedOperator,
  RowClasses,
  RowEdits,
  RowWords,
} from './condition-builder'
import type { FilterRowDraft } from './filter-rows'
import type { ReactElement, RefObject } from 'react'

/**
 * The rows panel the bar's « Add filter » opens: every applied condition as a
 * row, plus an empty row when none applies; « Add a condition » under the last
 * row, disabled at the twentieth; « Reset filters » in the footer while the bar
 * holds conditions it was not declared with.
 *
 * Loaded on the first open, inside the filter-bar island: a reader who never
 * builds a condition never downloads it. Focus lands on the first row's Field
 * select when it opens; Escape, which the bar's root handles, closes it and
 * returns focus to « Add filter ».
 */

interface FilterRowsPanelProps extends RowEdits {
  readonly rows: readonly FilterRowDraft[]
  readonly combinator: 'and' | 'or'
  readonly fields: readonly OfferedField[]
  readonly windows: readonly OfferedOperator[]
  readonly words: RowWords
  readonly classes: RowClasses
  /** Twenty rows are drawn: no other can be added. */
  readonly full: boolean
  /** The bar holds conditions it was not declared with: Reset filters is offered. */
  readonly canReset: boolean
  readonly onAddRow: () => void
  readonly onReset: () => void
  /** Told once the panel is drawn, so the popover is placed around its real size. */
  readonly onDrawn: () => void
}

/**
 * Where focus goes once a row is removed: the Field select of the row now in
 * its place, else of the last row, else « Add a condition ». Its button is gone,
 * and focus left on the page body would leave the panel, so neither Tab nor
 * Escape would reach it any more.
 */
function useFocusAfterRemove(
  rows: readonly FilterRowDraft[],
  onRemoveRow: (id: number) => void
): {
  readonly panel: RefObject<HTMLDivElement | null>
  readonly removeRow: (id: number) => void
} {
  const panel = useRef<HTMLDivElement>(null)
  const removedAt = useRef<number | undefined>(undefined)
  const removeRow = useCallback(
    (id: number) => {
      removedAt.current = rows.findIndex((row) => row.id === id)
      onRemoveRow(id)
    },
    [rows, onRemoveRow]
  )
  useEffect(() => {
    const at = removedAt.current
    const root = panel.current
    if (at === undefined || root === null) return
    removedAt.current = undefined
    const selects = root.querySelectorAll<HTMLElement>('[data-filter-field-select]')
    const target = selects[Math.min(at, selects.length - 1)] ?? root.querySelector('button')
    target?.focus()
  }, [rows])
  return { panel, removeRow }
}

export default function FilterRowsPanel(props: FilterRowsPanelProps): ReactElement {
  const { rows, words, classes, full, canReset, onAddRow, onReset, onDrawn } = props
  const firstField = useRef<HTMLSelectElement>(null)
  const { panel, removeRow } = useFocusAfterRemove(rows, props.onRemoveRow)
  useEffect(() => {
    firstField.current?.focus()
    onDrawn()
  }, [onDrawn])
  return (
    <div
      ref={panel}
      data-slot="filter-bar-rows"
      className={classes.rows}
    >
      {rows.map((row, index) => (
        <FilterRow
          key={row.id}
          {...props}
          onRemoveRow={removeRow}
          row={row}
          index={index}
          fieldRef={index === 0 ? firstField : undefined}
        />
      ))}
      <div className={classes.footer}>
        <button
          type="button"
          data-slot="button"
          data-variant="outline"
          data-size="sm"
          disabled={full}
          data-filter-add-row
          onClick={onAddRow}
          className={classes.addRow}
        >
          {words.addCondition}
        </button>
        {canReset && (
          <button
            type="button"
            data-slot="button"
            data-variant="ghost"
            data-size="sm"
            onClick={onReset}
            className={classes.reset}
          >
            {words.reset}
          </button>
        )}
      </div>
    </div>
  )
}
