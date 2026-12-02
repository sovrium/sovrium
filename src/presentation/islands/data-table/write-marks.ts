/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useSyncExternalStore } from 'react'
import { writeWord } from '../runtime/apply-write-words'
import { useFieldRefusal, usePendingRecord } from '../runtime/planned-query'

/**
 * What a grid row and cell show of the page's writes (`runtime/apply-write.ts`):
 * a row whose save is unanswered is busy for assistive technology and says
 * "Saving…" beside its first cell — a word and a shape, never a colour alone —
 * and a value the server refused is said under its cell, which is marked
 * invalid (`cell-write-notes.tsx` draws both words).
 */

/**
 * The records someone else changed a moment ago, as the write runtime says
 * (`runtime/apply-write-remote.ts` raises `sovrium:remote-change`): heard by
 * an event, so the runtime and the grid share no module.
 */
const remote = { marked: new Set<string>(), version: 0, listeners: new Set<() => void>() }
const remoteKey = (table: string, id: unknown): string =>
  `${table.toLowerCase()}\u0000${String(id)}`
if (typeof document !== 'undefined') {
  document.addEventListener('sovrium:remote-change', (event) => {
    const { table, id, on } = (event as CustomEvent<{ table: string; id: string; on: boolean }>)
      .detail
    if (on) remote.marked.add(remoteKey(table, id))
    else remote.marked.delete(remoteKey(table, id))
    remote.version += 1
    remote.listeners.forEach((listener) => listener())
  })
}
const subscribeRemote = (listener: () => void): (() => void) => {
  remote.listeners.add(listener)
  return () => remote.listeners.delete(listener)
}

/** Whether someone else changed the record `id` of `table` a moment ago. */
export function useRemoteChange(table: string | undefined, id: unknown): boolean {
  useSyncExternalStore(
    subscribeRemote,
    () => remote.version,
    () => 0
  )
  return table !== undefined && remote.marked.has(remoteKey(table, id))
}

/** A row's marks while its save is unanswered: its attributes and its word. */
export function useRowWriteMarks(table: string | undefined, id: unknown) {
  const pending = usePendingRecord(table, id)
  // Someone else's change, marked a moment and silent for assistive technology.
  const remote = useRemoteChange(table, id) ? ({ 'data-remote-change': 'true' } as const) : {}
  return pending
    ? {
        attrs: { 'aria-busy': true, 'data-pending': 'true', ...remote } as const,
        word: writeWord('write.saving'),
      }
    : { attrs: remote, word: undefined }
}

/** A cell's refusal: its attributes, and the server's words. */
export function useCellRefusal(table: string | undefined, id: unknown, field: string | undefined) {
  const refusal = useFieldRefusal(table, id, field)
  return { attrs: refusal === undefined ? {} : ({ 'aria-invalid': true } as const), refusal }
}
