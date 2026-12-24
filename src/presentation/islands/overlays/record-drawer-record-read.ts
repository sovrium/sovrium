/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-drawer's DB-table record read: the GET per (table, id), the
 * form-ready string copy the editable controls bind to, and the inverse — the
 * value each field writes back. Split out of
 * `record-drawer-island.tsx` to keep that island inside its size cap.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { usePlannedQuery, type PlannedReads } from '../runtime/planned-query'
import { createRecordsClient } from '../runtime/rpc-client'
import {
  toDisplayRecord,
  toEntryFormValues,
  type ValueEntry,
  type Values,
} from './record-drawer-values'

export type { Values } from './record-drawer-values'
export type RawRecord = Record<string, unknown>

export const EMPTY_RECORD: RawRecord = {}

/** The pause before the one automatic re-read of a failed record read. */
const READ_RETRY_DELAY_MS = 300

/**
 * The records API's answer for one id: its RAW values (structured display needs
 * them), or `notFound` when it answers `404` — which it does alike for an id
 * that does not exist and for a row its reader may not read.
 */
type RecordRead = { readonly record: RawRecord; readonly notFound: boolean }

/** The records routes, asked as this page's reader. */
const records = createRecordsClient(typeof window === 'undefined' ? '' : window.location.origin)

/**
 * Read one record. A `404` is an answer (the record is not there for this
 * reader); any other failure — a dropped connection, a `5xx` from a proxy —
 * THROWS, so the read is retried and then reported, never seeded as an empty
 * record whose blank fields a Save would write over the stored one.
 */
async function fetchRecord(
  table: string,
  recordId: string,
  everyLanguage: boolean,
  signal: AbortSignal
): Promise<RecordRead> {
  const res = await records.api.tables[':tableId'].records[':recordId'].$get(
    {
      param: { tableId: table, recordId: encodeURIComponent(recordId) },
      // A translatable field is edited in every language: its whole map is read.
      query: everyLanguage ? { lang: '*' } : {},
    },
    { init: { signal } }
  )
  if (res.status === 404) return { record: {}, notFound: true }
  if (!res.ok) throw new Error(`Record read failed (${res.status})`)
  const body = (await res.json()) as { readonly record?: RawRecord }
  return { record: body.record ?? (body as RawRecord), notFound: false }
}

/**
 * What the drawer's record read declares: a row element, so a write of the
 * record anywhere on the page changes it at once, and the page reads it again
 * when a write it cannot patch concerns it.
 */
const recordReads = (table: string): PlannedReads => ({
  reads: [table],
  class: 'rows',
  rows: { table, shape: 'record' },
})

/** Whether the sheet edits a translatable field, whose every language it reads. */
const readsEveryLanguage = (entries: ReadonlyArray<ValueEntry>): boolean =>
  entries.some((entry) => entry.languages !== undefined)

/**
 * The controls' values once the record is read again under an open sheet:
 * each value the person changed since the sheet was seeded (`before`) stays,
 * every other one takes the record's new value (`next`).
 */
export const keepTyped = (held: Values, before: Values, next: Values): Values => ({
  ...next,
  ...Object.fromEntries(
    Object.entries(held).filter(([key, value]) => value !== (before[key] ?? ''))
  ),
})

/** The record cannot be shown: the drawer offers nothing to edit or save. */
const answeredNotFound = (
  enabled: boolean,
  query: { readonly isFetching: boolean; readonly data?: RecordRead | undefined }
): boolean => enabled && !query.isFetching && query.data?.notFound === true

/** The open drawer's record, its editable copy's baseline, and the state of its read. */
interface TableRecordRead {
  readonly record: RawRecord
  readonly baseline: Values | undefined
  readonly loading: boolean
  readonly notFound: boolean
  readonly readFailed: boolean
  readonly retry: () => void
}

/**
 * Copy each response into the controls, and say which response was copied.
 * The record read again under the open sheet (a write elsewhere on the page)
 * keeps what the person typed since it was seeded; the rest follows the
 * record. `at` names the record the sheet is `open` on.
 */
function useSeededValues(seed: {
  readonly data: RawRecord | undefined
  readonly entries: ReadonlyArray<ValueEntry>
  readonly setValues: Dispatch<SetStateAction<Values>>
  readonly open: boolean
  readonly at: readonly unknown[]
}): RawRecord | undefined {
  const { data, entries, setValues, open, at } = seed
  const [seeded, setSeeded] = useState<RawRecord | undefined>(undefined)
  // What the controls were last seeded with, and for which record.
  const seededWith = useRef<{ readonly key: string; readonly values: Values } | undefined>(
    undefined
  )
  const key = open ? JSON.stringify(at) : undefined
  useEffect(() => {
    if (key === undefined) seededWith.current = undefined
  }, [key])
  useEffect(() => {
    if (data === undefined || key === undefined) return
    const next = toEntryFormValues(data, entries)
    const before = seededWith.current?.key === key ? seededWith.current.values : undefined
    seededWith.current = { key, values: next }
    setValues((held) => (before === undefined ? next : keepTyped(held, before, next)))
    setSeeded(data)
    // The entries are fixed for the sheet's life. A new response reseeds, and so
    // does an open: a read that answered after the sheet closed is seeded then.
  }, [data, key, setValues])
  return seeded
}

/**
 * Read the DB-table record for the open drawer, and seed the editable copy.
 *
 * The record is read per (table, id) and re-read on EVERY open — the drawer is
 * an edit surface, so a copy cached from a previous open could be a value the
 * operator has since changed through the grid. `staleTime` is therefore left at
 * zero, and re-enabling the query on open is what re-issues the GET.
 *
 * The effect this replaced had no cancellation at all: a second open before the
 * first response landed could paint the earlier record over the later one.
 * Keying the read retires that race rather than guarding it — a response for a
 * key nothing is observing is never rendered.
 *
 * Seeding `values` stays an effect, and that is not a leftover. `values` is not
 * the server's state: it is the operator's draft, diverging from the response
 * the moment they type. The LOAD GATE is what makes the seeding safe — the body
 * accepts no input until `loading` clears, so this can never overwrite a
 * keystroke.
 *
 * The gate clears on the SEEDING, not on the response. The response lands one
 * commit before the effect copies it into `values`, and a gate keyed on the
 * fetch alone unlocked the inputs for that commit while they were still empty —
 * a keystroke in that window was then overwritten, or the reader saw a blank
 * field. `seeded` remembers which response was copied; until it is the one on
 * screen, the drawer stays locked.
 */
export function useTableRecordRead(read: {
  readonly open: boolean
  readonly table: string | undefined
  readonly recordId: string | undefined
  readonly setValues: Dispatch<SetStateAction<Values>>
  readonly entries: ReadonlyArray<ValueEntry>
}): TableRecordRead {
  const { open, table, recordId, setValues, entries } = read
  const enabled = open && Boolean(table) && Boolean(recordId)
  const recordQuery = usePlannedQuery({
    queryKey: ['record-drawer', 'table-record', table, recordId],
    meta: recordReads(table ?? ''),
    queryFn: ({ signal }) =>
      fetchRecord(table ?? '', recordId ?? '', readsEveryLanguage(entries), signal),
    enabled,
    // One automatic retry: a single dropped read opens on the record; a read
    // that fails twice is reported, with Retry, rather than retried forever.
    retry: 1,
    retryDelay: READ_RETRY_DELAY_MS,
    refetchOnWindowFocus: false,
  })
  const { refetch } = recordQuery
  const retry = useCallback(() => void refetch(), [refetch])

  const data = recordQuery.data?.record
  const shown = useMemo(
    () => (data === undefined ? undefined : toDisplayRecord(data, entries)),
    [data, entries]
  )
  const baseline = useMemo(
    () => (data === undefined ? undefined : toEntryFormValues(data, entries)),
    [data, entries]
  )
  const seeded = useSeededValues({
    data,
    entries,
    setValues,
    open: enabled,
    at: [table, recordId],
  })

  return {
    record: shown ?? EMPTY_RECORD,
    baseline,
    notFound: answeredNotFound(enabled, recordQuery),
    // The read and its retry both failed: nothing was loaded, so nothing may be
    // edited or saved. It stays set through a Retry until a read succeeds.
    readFailed: enabled && recordQuery.isError,
    retry,
    // True while the record GET is in flight, and until its response is in the
    // inputs — see the LOAD GATE note above for why the body is inert until then.
    loading: enabled && (recordQuery.isFetching || (data !== undefined && seeded !== data)),
  }
}
