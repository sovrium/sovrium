/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageReads } from './page-write-state'
import type { JoinedReads } from './page-write-state'

/**
 * The page's connection came back after a drop (`apply-write-remote.ts` hands
 * it the `reconnect` event): what changed meanwhile was never sent, so the page
 * reads again what it shows, in one request. The write runtime is handed in,
 * never imported: this file is not part of it.
 */

/** Whether the tab is hidden, `run` then waiting until it is shown (the same `run` once). */
export const waitsShown = (run: () => void): boolean => {
  if (typeof document === 'undefined' || !document.hidden) return false
  document.addEventListener('visibilitychange', run, { once: true })
  return true
}

let shown: () => void = () => undefined
const whenShown = (): void => shown()

/**
 * Read again every table `tablesOf` names, through `write` (the write runtime's
 * `applyWrite`), in one request: for that turn the lists join the page's batched
 * read (`JoinedReads`), loaded first on a page whose figures did not load it (a
 * page of lists alone); failing to load, each reads alone. Hidden: once shown,
 * on one listener however many drops (`whenShown`, running the latest `shown`).
 */
export function readPageAgain(
  tablesOf: () => readonly string[],
  write: (tables: readonly string[]) => unknown
): void {
  shown = () => readPageAgain(tablesOf, write)
  if (waitsShown(whenShown)) return
  const tables = [...new Set(tablesOf())]
  if (tables.length === 0) return
  const read = (): void => {
    const key = Symbol.for('sovrium-join')
    ;(globalThis as JoinedReads)[key] = pageReads.batched
    setTimeout(() => delete (globalThis as JoinedReads)[key], 0)
    void write(tables)
    // Every read of the turn is waiting: sent now, not a turn later.
    pageReads.flush?.()
  }
  if (pageReads.batched) read()
  else void import('./batched-read').then(read, read)
}
