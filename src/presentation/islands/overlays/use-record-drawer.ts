/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  withRecordTextFields,
  type RecordTextFields,
} from '@/domain/models/app/tables/record-text-service'
import { resolvePageLocale } from '@/presentation/islands/runtime/page-locale'
import { useRecordQuery } from '../hooks/use-record-query'
import { dispatch } from '../runtime/event-bus'
import { clearDrawerAddress, NEW_RECORD_ADDRESS, writeDrawerAddress } from './record-drawer-address'
import {
  EMPTY_RECORD,
  useTableRecordRead,
  type RawRecord,
  type Values,
} from './record-drawer-record-read'
import { holdsLoadedValues } from './record-drawer-values'
import { useCreateTrigger } from './use-record-drawer-create'
import { useDeepLinkOpen, useOpenDrawerEvent } from './use-record-drawer-open'
import type { ValueEntry } from './record-drawer-values'
import type { SystemDetailSource } from '@/domain/models/app/pages/components/system-detail-source'

/**
 * The record drawer's state: which record it is open on, the record it
 * loaded, and the open, close and save handlers its body is wired to.
 */

/** An entry a new record starts from: its name and the default it declares. */
export type DrawerEntry = ValueEntry & { readonly defaultValue?: string }

/** The values a new record starts with: each entry's declared default. */
const defaultValues = (entries: ReadonlyArray<DrawerEntry>): Values =>
  Object.fromEntries(
    entries.flatMap((entry) =>
      entry.defaultValue === undefined ? [] : [[entry.name, entry.defaultValue] as const]
    )
  )

/** What the drawer is: its id, its binding, whether a bare address opens it, its entries. */
export interface RecordDrawerBinding {
  readonly id: string | undefined
  readonly table: string | undefined
  readonly system: SystemDetailSource | undefined
  readonly deepLink: boolean
  readonly entries: ReadonlyArray<DrawerEntry>
  /** The server's word that opening a record marks it read for this reader. */
  readonly marksRead?: boolean
}

/** What the mark needs to know of the open: where, and whether its record answered. */
interface OpenedRecord {
  readonly open: boolean
  readonly table: string | undefined
  readonly recordId: string | undefined
  readonly answered: boolean
}

/**
 * Mark the record the panel opened read, ONCE per open: after its own read
 * answered with the record, never for a missing one or a new one. The guard
 * keys on the record opened, not on the read, so a re-read (a retry, or the
 * refresh the announcement below causes) sends nothing more; closing the panel
 * clears it, so the next open marks again. Once marked, the grids bound to the
 * table are told, so the row loses its unread marker.
 */
function useMarkOpenedRecordRead(enabled: boolean, opened: OpenedRecord): void {
  const marked = useRef<string | undefined>(undefined)
  const { open, table, recordId, answered } = opened
  useEffect(() => {
    if (!open) marked.current = undefined
  }, [open])
  useEffect(() => {
    if (!enabled || !open || !answered || table === undefined || recordId === undefined) return
    if (marked.current === recordId) return
    marked.current = recordId
    const address = `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/read`
    void fetch(address, { method: 'POST' })
      .then((res) => {
        if (res.ok) dispatch('sovrium:crud-success', { table, operation: 'update', recordId })
      })
      // A mark that did not land leaves the record unread; the panel stays as it is.
      .catch(() => undefined)
  }, [enabled, open, answered, table, recordId])
}

/**
 * The opened record's read, which also marks it read when the panel marks
 * (`marksRead`): its record answered, and the panel is not creating one.
 */
function useOpenedRecordRead(
  binding: RecordDrawerBinding,
  opened: Pick<Parameters<typeof useTableRecordRead>[0], 'open' | 'recordId' | 'setValues'>
): ReturnType<typeof useTableRecordRead> {
  const { table, entries } = binding
  const { open, recordId } = opened
  const read = useTableRecordRead({ ...opened, table, entries })
  const answered =
    read.baseline !== undefined && !read.loading && !read.notFound && !read.readFailed
  useMarkOpenedRecordRead(binding.marksRead === true, { open, table, recordId, answered })
  return read
}

/** The drawer's open lifecycle + DB-table record fetch, keyed to the dispatched id. */
export function useRecordDrawer(binding: RecordDrawerBinding) {
  const { id, table, system, entries } = binding
  const [open, setOpen] = useState(false)
  const [recordId, setRecordId] = useState<string | undefined>()
  const [creating, setCreating] = useState(false)
  const [values, setValues] = useState<Values>({})
  const openRef = useRef(false)
  openRef.current = open

  // A record id, or — opened with no record — a new one starting from the
  // declared defaults. Only a table-bound sheet creates: a system detail has
  // nothing to post to.
  const openOn = useCallback(
    (target: string) => {
      const create = target === NEW_RECORD_ADDRESS
      if (create && !table) return
      setRecordId(create ? undefined : target)
      setCreating(create)
      if (create) setValues(defaultValues(entries))
      setOpen(true)
      if (create && id) writeDrawerAddress(id, NEW_RECORD_ADDRESS)
    },
    [id, table, entries]
  )
  const startCreate = useCallback(() => openOn(NEW_RECORD_ADDRESS), [openOn])
  useOpenDrawerEvent(id, { table: Boolean(table), system: Boolean(system) }, openOn)
  useCreateTrigger(id, table, startCreate)
  useDeepLinkOpen(
    { id, bound: Boolean(table || system), deepLink: binding.deepLink },
    openRef,
    openOn
  )

  const read = useOpenedRecordRead(binding, { open: open && !creating, recordId, setValues })
  const close = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) setCreating(false)
      if (!next && id) clearDrawerAddress(id)
    },
    [id]
  )

  // Nothing to save: an opened record whose controls still hold what it loaded.
  const unchanged = !creating && holdsLoadedValues(values, read.baseline, entries)
  // What closing would lose: a new record's values once one differs from its declared
  // defaults; a loaded record's edit (one still loading holds nothing to lose).
  const holdsEdit = creating
    ? !holdsLoadedValues(values, defaultValues(entries), entries)
    : !unchanged && read.baseline !== undefined && !read.loading
  return {
    ...{ open, setOpen: close, recordId, creating, record: read.record, values, setValues },
    ...{ unchanged, holdsEdit },
    ...{ loaded: read.baseline, loading: read.loading },
    ...{ notFound: read.notFound, readFailed: read.readFailed, retry: read.retry },
  }
}

/**
 * Resolve the drawer's effective record: the DB-table fetch (`tableRecord`) OR,
 * for a system DETAIL binding, the SINGLE record from the shared single-record
 * detail query (the same hook the record-field / page-record islands use). The
 * detail query is disabled (a no-op) for a DB-table binding. The resolved record
 * feeds the ONE shared body — so CAP-3 structured fields, CAP-1 footer `$record.*`
 * actions, and read-only display all read the SAME record regardless of binding.
 *
 * With `recordText` (how each formatted field of the table reads, resolved by the
 * server) the record carries its formatted text in the page's language, which the
 * slot and a confirm prompt print — the text a record page prints for the same
 * value. Every address site keeps reading the stored value.
 *
 * `readFailed` is true when a system detail read failed, so the sheet can say
 * the record could not be read instead of drawing its fields empty.
 */
export function useDrawerRecord(
  system: SystemDetailSource | undefined,
  recordId: string | undefined,
  tableRecord: RawRecord,
  recordText?: RecordTextFields
): { readonly record: RawRecord; readonly readFailed: boolean } {
  const systemQuery = useRecordQuery('record-drawer', system ? { system } : undefined, recordId)
  const record = system ? (systemQuery.data ?? EMPTY_RECORD) : tableRecord
  const formatted = useMemo(
    () => withRecordTextFields(record, recordText, resolvePageLocale(), new Date()) as RawRecord,
    [record, recordText]
  )
  // A system detail read that failed — refused, or the server down — leaves no
  // record to draw: the sheet says so rather than drawing every field empty.
  return { record: formatted, readFailed: system !== undefined && systemQuery.isError }
}
