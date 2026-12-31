/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildFilterExpression, parseFilterSet } from '@/presentation/design/filter-expression'
import {
  usePublishedValueInAddress,
  useSharedFilterPublisher,
} from '../hooks/use-shared-filter-publisher'
import {
  appliedOf,
  isCompleteRow,
  MAX_ROWS,
  rowsOf,
  setKey,
  withField,
  withOperator,
  type ConditionSet,
  type FilterRowDraft,
} from './filter-rows'
import { useKeptFilter } from './use-kept-filter'
import type { OnlineChoiceValue } from './online-choice'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react'

/**
 * The expression with the Online / Offline choice added beside the bar's other
 * conditions — always under the outer `and`, so an `or` bar still narrows to
 * the people it names.
 */
function withOnlineLeaf(expression: string, online: OnlineChoiceValue): string {
  if (online === undefined) return expression
  const leaf = { field: 'online', operator: 'eq', value: online }
  if (expression === '') return JSON.stringify({ and: [leaf] })
  const parsed = JSON.parse(expression) as { readonly and: readonly unknown[] }
  return JSON.stringify({ and: [...parsed.and, leaf] })
}

/**
 * Publish the bar's expression whenever it changes, except an EMPTY opening
 * set: it narrows nothing, and sending it would re-key every subscriber's query
 * from the untouched state to an explicit `filter: ''` that builds the identical
 * request, so each grid on the channel would read its first page twice. Once
 * the reader has edited the set, an emptied one IS published, so the
 * subscribers drop the cleared filter.
 *
 * A change of the applied set is also where every list on the channel goes back
 * to its first window: the lists that page through their island re-key on the
 * new filter and start again from it; a list the server draws in windows reads
 * the new set through its channel refresh, from its first window.
 */
function usePublishExpression(publish: (value: unknown) => void, expression: string): void {
  const edited = useRef(false)
  useEffect(() => {
    if (!edited.current && expression === '') return
    edited.current = true
    publish(expression)
  }, [publish, expression])
}

/** The bar's opening set: the address it mirrors itself in, else what the server opened it on. */
function useOpeningSet(
  bindTo: string,
  url: boolean,
  conditions: readonly FilterBarCondition[] | undefined,
  combinator: 'and' | 'or'
): ConditionSet {
  const restored = usePublishedValueInAddress({ bindTo, param: 'filter', url })
  const [opening] = useState<ConditionSet>(() =>
    typeof restored === 'string' && restored !== ''
      ? parseFilterSet(restored)
      : { combinator, conditions: conditions ?? [] }
  )
  return opening
}

/** The edits a reader makes to the rows, each by a row's id or an applied condition's rank. */
function useRowEdits(
  setRows: Dispatch<SetStateAction<readonly FilterRowDraft[]>>,
  edit: (id: number, change: (row: FilterRowDraft) => FilterRowDraft) => void,
  emptyRow: () => FilterRowDraft,
  fields: readonly FilterBarField[]
) {
  return {
    removeApplied: useCallback(
      (index: number) =>
        setRows((previous) => {
          const target = previous.filter(isCompleteRow)[index]
          return previous.filter((row) => row !== target)
        }),
      []
    ),
    removeRow: useCallback(
      (id: number) => setRows((previous) => previous.filter((row) => row.id !== id)),
      []
    ),
    addRow: useCallback(
      () =>
        setRows((previous) => (previous.length >= MAX_ROWS ? previous : [...previous, emptyRow()])),
      [emptyRow]
    ),
    chooseField: useCallback(
      (id: number, name: string) =>
        edit(id, (row) =>
          withField(
            row,
            fields.find((field) => field.name === name)
          )
        ),
      [edit, fields]
    ),
    chooseOperator: useCallback(
      (id: number, operator: string) => edit(id, (row) => withOperator(row, operator)),
      [edit]
    ),
    commitValue: useCallback(
      (id: number, value: string) => edit(id, (row) => ({ ...row, value })),
      [edit]
    ),
  }
}

/** The rows and their combinator, with every edit a reader makes to them. */
function useRows(opening: ConditionSet, fields: readonly FilterBarField[]) {
  const lastId = useRef(0)
  const newId = useCallback((): number => {
    lastId.current += 1
    return lastId.current
  }, [])
  const [rows, setRows] = useState(() => rowsOf(opening.conditions, newId))
  const [combinator, setCombinator] = useState(opening.combinator)
  const emptyRow = useCallback((): FilterRowDraft => ({ id: newId(), value: '' }), [newId])
  const edit = useCallback(
    (id: number, change: (row: FilterRowDraft) => FilterRowDraft) =>
      setRows((previous) => previous.map((row) => (row.id === id ? change(row) : row))),
    []
  )
  const edits = useRowEdits(setRows, edit, emptyRow, fields)
  return {
    rows,
    setRows,
    combinator,
    setCombinator,
    emptyRow,
    newId,
    edits: { ...edits, chooseCombinator: setCombinator },
  }
}

/**
 * Whether the panel is open, and its two moves. Opening lists the applied rows,
 * or one empty row when none applies. Escape closes it and hands focus back to
 * the add control, as shadcn/ui's popover (Base UI) does; the bar's root
 * listens, so it holds wherever focus is inside the panel.
 */
function usePanel(
  setRows: (change: (previous: readonly FilterRowDraft[]) => readonly FilterRowDraft[]) => void,
  emptyRow: () => FilterRowDraft
) {
  const [open, setOpen] = useState(false)
  const addRef = useRef<HTMLButtonElement>(null)
  const toggleOpen = useCallback(() => {
    if (!open) {
      setRows((previous) => {
        const complete = previous.filter(isCompleteRow)
        return complete.length > 0 ? complete : [emptyRow()]
      })
    }
    setOpen((previous) => !previous)
  }, [open, setRows, emptyRow])
  const closeOnEscape = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Escape' || !open) return
      event.preventDefault()
      setOpen(false)
      addRef.current?.focus()
    },
    [open]
  )
  return { open, addRef, toggleOpen, closeOnEscape }
}

/** What the bar's state starts from. */
interface FilterBarStateInput {
  readonly bindTo: string
  readonly url: boolean
  readonly fields: readonly FilterBarField[]
  readonly combinator: 'and' | 'or'
  readonly initialConditions: readonly FilterBarCondition[] | undefined
  /** The Online / Offline choice, published beside the conditions. */
  readonly online: OnlineChoiceValue
  /** The key the reader's set is kept under; none for a visitor. */
  readonly keptKey: string | undefined
  /** The set the bar is declared with, which Reset filters brings back. */
  readonly declared: ConditionSet
}

/**
 * The rows the bar is holding, the conditions they apply, the expression it
 * publishes, and every edit a reader can make to them.
 *
 * The rows are the one source: the applied set is the rows that are complete,
 * the chips draw it, and the publish runs as an EFFECT on its expression, so
 * the opening set is published on mount by the same path that publishes an
 * edit. An incomplete row narrows nothing and is never published or kept.
 *
 * With `url` the expression is also mirrored in the page address, as
 * `?<channel>.filter=`, and a page opened on such an address starts from the
 * conditions it carries. For a signed-in reader (`keptKey`), the applied set is
 * kept in her view state after each burst of changes (`use-kept-filter.ts`).
 *
 * A fresh publisher object literal per render is deliberate and free: the
 * publisher memoizes on `bindTo` / `param` (both primitives), not on its identity.
 */
export function useFilterBarState({
  bindTo,
  url,
  fields,
  combinator: openingCombinator,
  initialConditions,
  online,
  keptKey,
  declared,
}: FilterBarStateInput) {
  const opening = useOpeningSet(bindTo, url, initialConditions, openingCombinator)
  const { rows, setRows, combinator, setCombinator, emptyRow, newId, edits } = useRows(
    opening,
    fields
  )
  const panel = usePanel(setRows, emptyRow)
  const conditions = useMemo(() => appliedOf(rows), [rows])

  const expression = useMemo(
    () => withOnlineLeaf(buildFilterExpression(conditions, fields, combinator), online),
    [conditions, fields, combinator, online]
  )
  const publish = useSharedFilterPublisher({ bindTo, param: 'filter', url })
  usePublishExpression(publish, expression)

  const applied = setKey({ combinator, conditions })
  const forget = useKeptFilter(keptKey, applied)
  const reset = useCallback(() => {
    setRows(rowsOf(declared.conditions, newId))
    setCombinator(declared.combinator)
    forget(setKey(declared))
  }, [declared, setRows, setCombinator, newId, forget])
  return {
    ...edits,
    ...panel,
    rows,
    conditions,
    combinator,
    expression,
    canReset: applied !== setKey(declared),
    full: rows.length >= MAX_ROWS,
    reset,
  }
}
