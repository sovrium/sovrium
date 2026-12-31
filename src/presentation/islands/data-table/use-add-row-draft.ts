/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useContext, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  type CoercionWords,
  coerceFieldValues,
  coercionWordsFrom,
  isComputedFieldType,
} from '../runtime/field-value-coercion'
import { postRecord } from './island/create-record-data'
import { GridQueryKeyContext } from './island/grid-query-key'
import { GridStringsContext, type GridStrings } from './island/grid-strings'
import { newRecordValues } from './new-record-values'
import type { FieldMetaMap } from '../hooks/use-inline-editing'
import type { SelectOptionLike } from '@/domain/models/app/tables/select-option'

/**
 * One column of the trailing add-row, as the row needs to know it: which
 * field it writes, what the reader calls it, what it takes, and whether a
 * record can be created without it.
 *
 * `field` is absent for the generated columns — the selection checkbox, the
 * row number, the action cluster — which the row must still span so its cells
 * line up under the grid's, but which hold nothing a new record could carry.
 */
export interface AddRowColumn {
  readonly field?: string
  readonly label: string
  readonly type?: string
  readonly required: boolean
  readonly options?: readonly SelectOptionLike[]
}

/** Whether a column takes a value on create at all. */
export const isWritableAddRowColumn = (column: AddRowColumn): boolean =>
  column.field !== undefined && !isComputedFieldType(column.type)

interface AddRowDraftState {
  /** Whether the row is activated — showing one control per column — or resting on its trigger. */
  readonly open: boolean
  /** What the reader has typed, by field. Never includes the prefill. */
  readonly values: Readonly<Record<string, unknown>>
  /** The refusal keeping the row open, named for the reader. */
  readonly error?: string
  /** The field whose bespoke editor (a picker, a date control) is open. */
  readonly activeEditor?: string
  readonly saving: boolean
}

const RESTING: AddRowDraftState = { open: false, values: {}, saving: false }

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/**
 * The first reason a draft cannot be posted, or `undefined` when it can.
 *
 * Required columns are checked HERE, before any request goes out, so the
 * refusal names the column in the form's own words (`form.requiredNamed`,
 * `<Label> is required` in English) and the draft stays exactly as typed — a
 * refusal that also erased the draft would punish the reader twice for one
 * mistake.
 */
function firstRefusal(
  columns: readonly AddRowColumn[],
  values: Readonly<Record<string, unknown>>,
  strings: GridStrings
): string | undefined {
  const missing = columns.find(
    (column) =>
      isWritableAddRowColumn(column) && column.required && isBlank(values[column.field ?? ''])
  )
  if (missing === undefined) return undefined
  return fillPlaceholders(strings['form.requiredNamed'] ?? '{label} is required', {
    label: missing.label,
  })
}

/** The typed field map a draft posts: coerced by the shared rule, blanks left off. */
function buildFields(
  columns: readonly AddRowColumn[],
  values: Readonly<Record<string, unknown>>,
  words: CoercionWords
): { readonly fields: Record<string, unknown>; readonly refused?: string } {
  const writable = columns.filter(isWritableAddRowColumn)
  const types = new Map(writable.map((column) => [column.field ?? '', column.type ?? '']))
  const labelOf = (field: string): string =>
    writable.find((column) => column.field === field)?.label ?? field
  const present = Object.fromEntries(
    Object.entries(values).filter(([field, value]) => types.has(field) && !isBlank(value))
  )
  const { accepted, refused } = coerceFieldValues(present, types, labelOf, words)
  const [first] = refused
  return {
    fields: Object.fromEntries(Object.entries(accepted).filter(([, value]) => value !== null)),
    ...(first && { refused: first.reason }),
  }
}

/** What sending a draft needs: where it goes, what was typed, and how the row moves on. */
interface DraftSend {
  readonly tableName: string
  readonly fields: Record<string, unknown>
  readonly opener: readonly unknown[] | undefined
  readonly onCreated: () => void
  readonly typed: AddRowDraftState
  readonly setState: (next: (state: AddRowDraftState) => AddRowDraftState) => void
}

/**
 * Send a draft's record, and return the row's state meanwhile. The record shows
 * in this grid at once, marked as saving, and in no other list until the server
 * answers (`runtime/apply-write.ts`), so the row closes; it comes back with
 * what was typed, and the reason, if the server refuses it.
 */
function sendDraft(send: DraftSend): AddRowDraftState {
  void postDraft(send)
  return send.opener === undefined
    ? { ...send.typed, saving: true, error: undefined }
    : { ...RESTING, saving: true }
}

/** The create itself, through the page's write once its entry point has loaded. */
async function postDraft({ tableName, fields, opener, onCreated, typed, setState }: DraftSend) {
  const { beginWrite } = await import('../runtime/apply-write')
  const write =
    opener === undefined
      ? undefined
      : beginWrite({ table: tableName, kind: 'create', values: fields, opener, inline: true })
  const outcome = await postRecord(tableName, fields, write?.headers)
  void write?.settle(outcome.answer)
  if (outcome.ok) {
    if (write === undefined) onCreated()
    setState((later) => (later.saving ? RESTING : later))
    return
  }
  setState(() => ({
    open: true,
    values: typed.values,
    saving: false,
    error: outcome.message ?? 'The record could not be created.',
  }))
}

/**
 * The draft behind one trailing add-row: its activation, the values typed
 * into it, the refusal keeping it open, and the commit that turns it into a
 * record.
 *
 * `prefill` is what the row's PLACE already says about the record — the
 * group value on a grouped grid — and is merged under the reader's own
 * values at commit time, never shown as something they typed. What the grid's
 * own filter says (`newRecordValues`) is under both.
 */
export function useAddRowDraft(params: {
  readonly tableName: string
  readonly columns: readonly AddRowColumn[]
  readonly fieldMeta?: FieldMetaMap
  readonly prefill: Readonly<Record<string, unknown>>
  readonly onCreated: () => void
}) {
  const { tableName, columns, fieldMeta, prefill, onCreated } = params
  const [state, setState] = useState<AddRowDraftState>(RESTING)
  const strings = useContext(GridStringsContext)
  const opener = useContext(GridQueryKeyContext)

  const open = useCallback((): void => setState({ ...RESTING, open: true }), [])
  const discard = useCallback((): void => setState(RESTING), [])
  const setValue = useCallback(
    (field: string, value: unknown): void =>
      setState((current) => ({ ...current, values: { ...current.values, [field]: value } })),
    []
  )
  const openEditor = useCallback(
    (field: string): void => setState((current) => ({ ...current, activeEditor: field })),
    []
  )
  const closeEditor = useCallback(
    (): void => setState((current) => ({ ...current, activeEditor: undefined })),
    []
  )

  const commit = useCallback((): void => {
    setState((current) => {
      if (!current.open || current.saving) return current
      const values = { ...prefill, ...current.values }
      const placed = newRecordValues(fieldMeta)
      const refusal = firstRefusal(columns, { ...values, ...placed }, strings)
      if (refusal !== undefined) return { ...current, error: refusal }
      const { fields: typed, refused } = buildFields(columns, values, coercionWordsFrom(strings))
      if (refused !== undefined) return { ...current, error: refused }
      const fields = { ...placed, ...typed }
      return sendDraft({ tableName, fields, opener, onCreated, typed: current, setState })
    })
  }, [columns, fieldMeta, prefill, tableName, onCreated, strings, opener])

  return { state, open, discard, setValue, openEditor, closeEditor, commit }
}
