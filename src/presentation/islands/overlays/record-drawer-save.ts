/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record drawer's Save: check, then PATCH what its reader may write — or,
 * opened with no record, POST a new one.
 *
 * What is sent is what the reader may write and nothing else: a structured
 * `renderAs` block and a field stamped `readOnly` (one their role may not
 * write, or a computed, AI or stamped field) never leave the drawer. An edit
 * sends, of those, only the fields whose value the reader changed, so a save is
 * never refused for a value the reader did not touch; a new record sends every
 * field that was filled.
 *
 * Two checks run before anything is sent. A JSON field whose text does not
 * parse is refused under the field. A REQUIRED field left blank is refused too:
 * for an edit with the form's banner; for a new record under the field itself,
 * the way the grid's create dialog marks it, because there every required field
 * starts blank.
 *
 * A create the server refuses keeps the drawer open with what was typed: a
 * message about a field lands under that field, and any other failure is one
 * designed sentence — never the response body.
 *
 * A save whose request gets no answer, the connection lost, is told in the
 * words every other write uses for it (`write.offline`), and is never sent
 * again by itself: the drawer stays open and the reader saves again.
 */

import { useCallback } from 'react'
import { consoleRequestIdOf } from '@/presentation/islands/runtime/console-request-id'
import { dispatch } from '@/presentation/islands/runtime/event-bus'
import { refusalMessageOf } from '@/presentation/islands/runtime/refusal-message'
import { readFieldErrors } from '@/presentation/islands/runtime/write-refusal'
import { isLinkList } from '../parts/crud-form/record-picker-value'
import { changedEntries } from './record-drawer-changes'
import { isStructured, type RecordDrawerField } from './record-drawer-field'
import { invalidJsonFields, toEntryWireValue, type Values } from './record-drawer-values'

export type FieldErrors = Readonly<Record<string, string>>

export interface SaveParams {
  readonly recordFields: ReadonlyArray<RecordDrawerField>
  readonly values: Values
  /**
   * The values the opened record loaded with: an edit sends only the fields
   * whose value differs from them (`record-drawer-changes.ts`). Absent before
   * the record loads, or when creating.
   */
  readonly loaded?: Values | undefined
  readonly table: string | undefined
  readonly recordId: string | undefined
  /** Opened with no record: Save creates one. */
  readonly creating?: boolean
  readonly setOpen: (open: boolean) => void
  /** The banner, and the request a server error failed the save under (console only). */
  readonly setError: (error: string | undefined, requestId?: string) => void
  readonly setFieldErrors: (errors: FieldErrors) => void
  /** The words the drawer refuses with, in the page language; English when absent. */
  readonly words: SaveWords
}

/** The words a refused save is told in. */
export interface SaveWords {
  /** A refused edit. */
  readonly failed?: string | undefined
  /** A create refused for a reason about no field. */
  readonly createFailed?: string | undefined
  /** A JSON field whose text does not parse. */
  readonly invalidJson?: string | undefined
  /** An edit the records API refuses as not found or forbidden. */
  readonly refused?: string | undefined
}

const CREATE_FAILED = 'Couldn’t save the record. Try again.'
const INVALID_JSON = 'Enter valid JSON.'
const REFUSED = 'You can’t change this record, or it no longer exists.'

/** `write.offline` in English, held equal to the catalogue by this file's test. */
const LOST = 'Your change was not saved: the connection was lost.'

/**
 * What a save no answer came for says: the page's own `write.offline`, else
 * English. Read here rather than through `apply-write-words.ts`, which would
 * ship every write word, in every language, to each element that saves.
 */
const lostSentence = (): string => {
  const words = document.documentElement.dataset['writeWords'] ?? '{}'
  return (JSON.parse(words) as Readonly<Record<string, string>>)['write.offline'] ?? LOST
}

/** The answers that say the record cannot be changed by this reader, or is gone. */
const isRefusal = (status: number): boolean => status === 403 || status === 404

/** Whether an answer took the write. */
const tookIt = (status: number): boolean => status >= 200 && status < 300

/** The fields a save sends: neither a structured block nor one the reader may not write. */
const writableFields = (fields: ReadonlyArray<RecordDrawerField>): readonly RecordDrawerField[] =>
  fields.filter(
    (field) =>
      !isStructured(field) && field.readOnly !== true && !field.button && field.type !== 'button'
  )

const isBlank = (values: Values, field: RecordDrawerField): boolean =>
  (values[field.name] ?? '').trim().length === 0

/** The words a blank required field is refused with — the form's own. */
const requiredMessage = (field: RecordDrawerField): string =>
  field.requiredMessage ?? `${field.label ?? field.name} is required`

/**
 * What stops a save before it is sent: invalid JSON per field, then a blank
 * required one, unless the server fills it on create.
 */
export function refusedBeforeSending(
  writable: readonly RecordDrawerField[],
  values: Values,
  creating: boolean,
  words: SaveWords
): { readonly fields: FieldErrors; readonly banner?: string } {
  const invalidJson = words.invalidJson ?? INVALID_JSON
  const json = Object.fromEntries(
    invalidJsonFields(writable, values).map((name) => [name, invalidJson])
  )
  const blanks = writable.filter((field) => field.required === true && isBlank(values, field))
  if (creating) {
    // A field the server fills on create (its default is resolved there) may be left blank.
    const required = Object.fromEntries(
      blanks.filter((f) => f.serverFills !== true).map((f) => [f.name, requiredMessage(f)])
    )
    return { fields: { ...required, ...json } }
  }
  const first = blanks[0]
  return { fields: json, ...(first === undefined ? {} : { banner: requiredMessage(first) }) }
}

/**
 * What a POST answered: the new id, or the per-field messages, or the one
 * sentence — with the request a console's server error was answered under.
 */
type CreateOutcome =
  | { readonly id: string }
  | { readonly refused: FieldErrors | string; readonly requestId?: string | undefined }

/** What a save sends as JSON; each `fetch` below names its own address and method. */
const jsonOf = (body: Readonly<Record<string, unknown>>) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** A save that got no answer, the connection lost. */
const noAnswer = (): undefined => undefined

async function postNewRecord(
  table: string,
  fields: Readonly<Record<string, unknown>>,
  failed: string
): Promise<CreateOutcome> {
  const res = await fetch(`/api/tables/${table}/records`, {
    method: 'POST',
    ...jsonOf({ fields }),
  }).catch(noAnswer)
  if (res === undefined) return { refused: lostSentence() }
  const body = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined
  if (res.ok) return { id: String(body?.['id'] ?? '') }
  const fieldErrors = res.status < 500 ? readFieldErrors(body) : undefined
  return { refused: fieldErrors ?? failed, requestId: consoleRequestIdOf(res.status, body) }
}

/** Whether a save sends a multi-valued link list. */
const sendsLinkList = (writable: readonly RecordDrawerField[]): boolean => writable.some(isLinkList)

/**
 * The PATCH of an edit: the status the records API answered, none when no
 * answer came. A save that sends
 * a multi-valued link list sends it as the whole set the drawer keeps
 * (`linkLists: 'replace'`), so a link taken off is removed by the same write —
 * and a refused save removes none.
 */
async function patchRecord(
  table: string,
  recordId: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly status: number | undefined; readonly message: string | undefined }> {
  const res = await fetch(`/api/tables/${table}/records/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    ...jsonOf(payload),
  }).catch(noAnswer)
  return { status: res?.status, message: res && (await refusalMessageOf(res)) }
}

/** The sentence a refused edit is told in; `undefined` when the answer took it. */
export function editRefusal(
  status: number | undefined,
  message: string | undefined,
  words: SaveWords
): string | undefined {
  if (status === undefined) return lostSentence()
  if (tookIt(status)) return undefined
  if (isRefusal(status)) return words.refused ?? REFUSED
  return message ?? words.failed ?? 'Operation failed'
}

/** Create the record; `false` when refused, with the refusal drawn. */
async function createRecord(
  params: SaveParams,
  table: string,
  writable: readonly RecordDrawerField[]
): Promise<boolean> {
  const { values, words } = params
  const filled = writable.filter((field) => !isBlank(values, field))
  const fields = Object.fromEntries(filled.map((f) => [f.name, toEntryWireValue(f, values)]))
  const outcome = await postNewRecord(table, fields, words.createFailed ?? CREATE_FAILED)
  if ('refused' in outcome) {
    if (typeof outcome.refused === 'string') params.setError(outcome.refused, outcome.requestId)
    else params.setFieldErrors(outcome.refused)
    return false
  }
  dispatch('sovrium:crud-success', { table, operation: 'create', recordId: outcome.id })
  return true
}

/** Update the record; `false` when refused, with the refusal drawn. */
async function updateRecord(
  params: SaveParams,
  table: string,
  writable: readonly RecordDrawerField[]
): Promise<boolean> {
  const { values, recordId, words } = params
  if (!recordId) return false
  const sent = changedEntries(writable, values, params.loaded)
  const payload = Object.fromEntries(sent.map((f) => [f.name, toEntryWireValue(f, values)]))
  const replace = sendsLinkList(sent) ? { linkLists: 'replace' } : {}
  const { status, message } = await patchRecord(table, recordId, { ...payload, ...replace })
  const refusal = editRefusal(status, message, words)
  if (refusal !== undefined) {
    params.setError(refusal)
    return false
  }
  dispatch('sovrium:crud-success', { table, operation: 'update', recordId })
  return true
}

/** Validate, then PATCH the writable fields — or POST a new record; refreshes the grid. */
export function useRecordSave(params: SaveParams): () => Promise<void> {
  const { recordFields, values, table, recordId, creating = false, words } = params
  const { setOpen, setError, setFieldErrors, loaded } = params
  return useCallback(async () => {
    const writable = writableFields(recordFields)
    const refused = refusedBeforeSending(writable, values, creating, words)
    setFieldErrors(refused.fields)
    setError(refused.banner)
    if (refused.banner !== undefined || Object.keys(refused.fields).length > 0 || !table) return
    const current = { recordFields, values, loaded, table, recordId, creating, words }
    const write = { ...current, setOpen, setError, setFieldErrors }
    const saved = creating
      ? await createRecord(write, table, writable)
      : await updateRecord(write, table, writable)
    if (saved) setOpen(false)
  }, [
    recordFields,
    values,
    loaded,
    table,
    recordId,
    creating,
    words,
    setOpen,
    setError,
    setFieldErrors,
  ])
}
