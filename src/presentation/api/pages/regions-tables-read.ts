/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tables a regions request names (`runtime/region-partial.ts`) that its
 * reader may read: the only ones its answer is decided from.
 *
 * A write's answer names only tables its reader may read, so a page asking
 * after a write loses nothing here. Any other name counts as no table at all:
 * one the app does not declare, and one it declares that this reader may not
 * read, are dropped alike, before a region is matched or anything is read for
 * one. The judgement is the one every server-drawn read of the page is made
 * under: the table's read gate for this reader (`callerTableGate`), then the
 * rows its records list admits her (`readReaderRows`, kept for the request, so
 * a region drawn afterwards asks nothing twice).
 */

import {
  callerReaderFromSession,
  callerTableGate,
} from '@/domain/models/app/tables/caller-record-gate-service'
import type { ReadReaderRows } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** The reader of a page request, as far as her tables go. */
interface TablesReader {
  readonly session?: SessionInfo | undefined
  /** The rows of a table her records list admits her; without it she reads none. */
  readonly readReaderRows?: ReadReaderRows | undefined
  /** The table passwords she typed on a page. */
  readonly unlockedReadPasswords?: ReadonlySet<string> | undefined
}

/** The declared names `asked` spells, whatever their case, each once. */
const declaredAmong = (app: App, asked: readonly string[]): readonly string[] => {
  const spelled = new Set(asked.map((name) => name.toLowerCase()))
  return (app.tables ?? [])
    .map((table) => table.name)
    .filter((name) => spelled.has(name.toLowerCase()))
}

/** The tables among `asked` that `reader` may read, by their declared names. */
export async function tablesReaderReads(
  app: App,
  asked: readonly string[],
  reader: TablesReader
): Promise<readonly string[]> {
  const { session, readReaderRows, unlockedReadPasswords } = reader
  if (asked.length === 0 || readReaderRows === undefined) return []
  const caller = callerReaderFromSession(session, app)
  const open = declaredAmong(app, asked).filter(
    (name) => callerTableGate(app, name, caller, unlockedReadPasswords).kind === 'open'
  )
  const listed = await Promise.all(
    open.map(async (name) => (await readReaderRows(app, name, session)).admission.kind !== 'no-row')
  )
  return open.filter((_, index) => listed[index] === true)
}
