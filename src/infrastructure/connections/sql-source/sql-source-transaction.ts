/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One operation of a table source on a reserved connection: its transaction,
 * read-only for a read, the operator's statement bound set for it, every
 * row counted against the page's byte budget as it arrives, and the statement
 * cancelled on the database, then its connection discarded (never returned),
 * when the engine's own timeout passes or its caller goes away: closing the
 * socket alone leaves the backend running its statement until it next writes.
 */

import {
  isTableSourceError,
  SourceRefusedStatement,
  SourceTimedOut,
  type TableSourceError,
} from '@/domain/errors/table-source-error'
import { toSourceError } from './sql-source-failure'
import { FRESH_BUDGET, spendOn } from './sql-source-gate'
import type { Statement } from './postgres-statements'
import type { ResolvedSqlConnection } from './sql-source-connection'
import type { ReservedSQL } from 'bun'

/**
 * Run one statement on the reserved connection; the pool keeps it to cancel.
 * A `streamed` read takes its rows through a cursor a batch at a time, counted
 * against the page's byte budget as they arrive.
 */
export type Execute = (
  statement: Statement,
  options?: { readonly streamed?: boolean }
) => Promise<readonly (readonly unknown[])[]>

/** What an operation asks of the pool. */
export interface PoolOperation<T> {
  readonly table: string
  readonly operation: string
  readonly readOnly: boolean
  readonly work: (execute: Execute) => Promise<T>
}

/** The statement in flight, kept to cancel it, and the backend running it. */
type InFlight = {
  current: { readonly cancel: () => unknown } | undefined
  /** The backend's process id, read when the transaction opened. */
  backend: number | undefined
}

/**
 * Ask the database to cancel the statement a backend is running, on another
 * connection of the pool (the reserved one is busy running it). Resolves
 * whether or not it could.
 */
export type CancelBackend = (backend: number) => Promise<unknown>

/** How many rows a streamed read fetches at a time. */
const STREAM_BATCH = 100

/** The statement runner of one transaction, counting every row against one budget. */
const executorOn = (reserved: ReservedSQL, connection: string, inFlight: InFlight): Execute => {
  const budget = { current: FRESH_BUDGET }
  const run = async (text: string, params: readonly unknown[]) => {
    const query = reserved.unsafe(text, [...params]).values()
    inFlight.current = query
    const rows = (await query) as readonly (readonly unknown[])[]
    inFlight.current = undefined
    budget.current = spendOn(budget.current, rows)
    if (budget.current.over) throw new SourceRefusedStatement({ connection, kind: 'over limit' })
    return rows
  }
  const fetchAll = async (
    gathered: readonly (readonly unknown[])[]
  ): Promise<readonly (readonly unknown[])[]> => {
    const batch = await run(`FETCH FORWARD ${String(STREAM_BATCH)} FROM sovrium_page`, [])
    const rows = [...gathered, ...batch]
    return batch.length < STREAM_BATCH ? rows : fetchAll(rows)
  }
  return async (statement, options) => {
    if (options?.streamed !== true) return run(statement.text, statement.params)
    await run(`DECLARE sovrium_page NO SCROLL CURSOR FOR ${statement.text}`, statement.params)
    const rows = await fetchAll([])
    await run('CLOSE sovrium_page', [])
    return rows
  }
}

/**
 * Discard the connection: the backend's statement cancelled on the database,
 * the query in flight cancelled here, and the connection closed, never
 * returned to the pool, so its slot is freed.
 */
const discard = (
  reserved: ReservedSQL,
  inFlight: InFlight,
  cancelBackend?: CancelBackend
): void => {
  if (inFlight.backend !== undefined && cancelBackend !== undefined) {
    void cancelBackend(inFlight.backend).catch(() => undefined)
  }
  inFlight.current?.cancel()
  void reserved.close().catch(() => undefined)
}

/**
 * Open the transaction, read-only for a read, with the operator's statement
 * bound as its timeout; answers the backend's process id, or `undefined` when unread.
 */
const openTransaction = async (
  connection: ResolvedSqlConnection,
  reserved: ReservedSQL,
  readOnly: boolean
): Promise<number | undefined> => {
  await reserved.unsafe(readOnly ? 'BEGIN READ ONLY' : 'BEGIN')
  const opened = (await reserved
    .unsafe("SELECT set_config('statement_timeout', $1, true), pg_backend_pid()", [
      String(connection.statementBoundMs),
    ])
    .values()) as readonly (readonly unknown[])[]
  const pid = Number(opened[0]?.[1])
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

/**
 * One transaction on a reserved connection, bounded by the aborting timeout,
 * and given up when its caller goes away (`signal`): either way the statement
 * is cancelled on the database and the connection discarded.
 */
export const transact = async <T>(
  connection: ResolvedSqlConnection,
  reserved: ReservedSQL,
  operation: PoolOperation<T>,
  ending: { readonly signal?: AbortSignal; readonly cancelBackend?: CancelBackend } = {}
): Promise<T | TableSourceError> => {
  const { signal, cancelBackend } = ending
  const inFlight: InFlight = { current: undefined, backend: undefined }
  const timing = { timedOut: false, gone: false }
  const timer = setTimeout(() => {
    timing.timedOut = true
    discard(reserved, inFlight, cancelBackend)
  }, connection.statementBoundMs + 1000)
  const onGone = () => {
    timing.gone = true
    discard(reserved, inFlight, cancelBackend)
  }
  signal?.addEventListener('abort', onGone, { once: true })
  try {
    inFlight.backend = await openTransaction(connection, reserved, operation.readOnly)
    // A caller gone while the transaction opened: nothing more is sent.
    if (timing.gone) throw new Error('the caller went away')
    const result = await operation.work(executorOn(reserved, connection.name, inFlight))
    await reserved.unsafe('COMMIT')
    await reserved.release()
    return result
  } catch (error) {
    // A failed transaction's connection is closed, never handed to another request.
    await reserved.close().catch(() => undefined)
    if (isTableSourceError(error)) return error
    if (timing.timedOut) return new SourceTimedOut({ connection: connection.name })
    if (timing.gone)
      return new SourceRefusedStatement({ connection: connection.name, kind: 'timed out' })
    return toSourceError(connection.name, error, !operation.readOnly)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onGone)
  }
}
