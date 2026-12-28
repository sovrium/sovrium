/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { isReadOnlyStatement } from '@/infrastructure/database/sql/read-only-statement'
import {
  queuedStatementRefusal,
  servedScope,
  stopReasonOf,
} from '@/infrastructure/database/sql/statement-abandonment'
import { statementFigureMoves } from '@/infrastructure/database/sql/statement-figures'
import { beginDbWork } from '@/infrastructure/telemetry/db-query-counter'
import type { ReaderFlightEnd, ReaderWatch, SqliteReaderPool } from './sqlite-reader-pool'
import type { ReaderShape, ReaderStatement } from './sqlite-reader-protocol'
import type { ScopeState } from '@/infrastructure/database/sql/statement-abandonment'
import type { SQLiteQueryExecutors } from 'drizzle-orm/sqlite-core'

/** A read with no refusal: it was issued outside any request. */
const neverRefused = (): undefined => undefined

/**
 * Call `onLeft` once `caller` aborts, at once when it already has; returns how
 * to stop watching. No caller, nothing to watch.
 */
const watchCaller = (caller: AbortSignal | undefined, onLeft: () => void): (() => void) => {
  if (caller === undefined) return () => undefined
  if (caller.aborted) {
    onLeft()
    return () => undefined
  }
  caller.addEventListener('abort', onLeft, { once: true })
  return () => caller.removeEventListener('abort', onLeft)
}

/**
 * The watch of one running read under the request `scope` that issued it:
 * given up when the request is abandoned before any of its writes went out,
 * when it outlives the operator's statement timeout (`timeoutMs`, restarted
 * after each statement of a batch), or when its `caller` leaves; counted as
 * running for nobody from then until its statement returns.
 */
const watchUnder = (
  scope: ScopeState,
  timeoutMs: number | undefined,
  caller: AbortSignal | undefined,
  giveUp: (error: Error) => void
): ReaderFlightEnd => {
  const flight: { abandoned: boolean; givenUp: boolean; timer?: ReturnType<typeof setTimeout> } = {
    abandoned: false,
    givenUp: false,
  }
  const abandon = (stopped: StatementStoppedError | undefined): void => {
    if (!flight.abandoned) statementFigureMoves.abandonedStarted()
    flight.abandoned = true
    if (stopped === undefined || flight.givenUp) return
    flight.givenUp = true
    if (stopped.reason === 'deadline') statementFigureMoves.timedOut()
    giveUp(stopped)
  }
  const onStop = (): void => {
    const reason = stopReasonOf(scope)
    // A request that wrote keeps its reads: they are counted, never given up.
    abandon(
      reason === undefined || scope.writeStarted ? undefined : new StatementStoppedError(reason)
    )
  }
  if (stopReasonOf(scope) === undefined) {
    scope.statements.signal.addEventListener('abort', onStop, { once: true })
  } else onStop()
  const unwatchCaller = watchCaller(caller, () => abandon(new StatementStoppedError('left')))
  const startTimer = (): void => {
    clearTimeout(flight.timer)
    if (timeoutMs === undefined || flight.givenUp) return
    flight.timer = setTimeout(() => abandon(new StatementStoppedError('deadline')), timeoutMs)
  }
  startTimer()
  const ended = (): void => {
    clearTimeout(flight.timer)
    unwatchCaller()
    scope.statements.signal.removeEventListener('abort', onStop)
    if (flight.abandoned) statementFigureMoves.abandonedEnded()
  }
  return Object.assign(ended, { progressed: startTimer })
}

/**
 * What the request issuing a read says about it, for its reader: refused when
 * its turn comes if the request was abandoned meanwhile, or if its `caller`
 * (the signal of the Effect awaiting it) left; once running, watched by
 * {@link watchUnder}. Outside any request, only its caller leaving gives it up.
 */
const watchOf = (sql: string, timeoutMs: number | undefined, caller?: AbortSignal): ReaderWatch => {
  const scope = servedScope()
  const queued = queuedStatementRefusal(sql) ?? neverRefused
  return {
    refusal: () => (caller?.aborted === true ? new StatementStoppedError('left') : queued()),
    running: (giveUp) =>
      scope === undefined
        ? watchCaller(caller, () => giveUp(new StatementStoppedError('left')))
        : watchUnder(scope, timeoutMs, caller, giveUp),
  }
}

/**
 * A plain read sent to a reader, under the request that issued it: timed as
 * its database work, and watched by its request ({@link watchOf}).
 */
const onReader =
  (readers: SqliteReaderPool, sql: string) =>
  (params: readonly unknown[], shape: ReaderShape): Promise<never> => {
    const endWork = beginDbWork()
    return readers
      .read({ sql, params: [...params], shape }, watchOf(sql, readers.statementTimeoutMs))
      .finally(endWork) as Promise<never>
  }

/**
 * Several reads on one snapshot sent to ONE reader as one batch ([internal ref] D6),
 * under the request that issued them: timed as one span of its database work,
 * watched as one read, the statement timer restarted after each statement.
 * `caller` is the signal of the Effect awaiting the rows.
 */
export const readBatchOnReader = (
  readers: SqliteReaderPool,
  batch: readonly ReaderStatement[],
  caller?: AbortSignal
): Promise<readonly unknown[]> => {
  const endWork = beginDbWork()
  return readers
    .readBatch(batch, watchOf(batch[0]?.sql ?? '', readers.statementTimeoutMs, caller))
    .finally(endWork) as Promise<readonly unknown[]>
}

/**
 * The executors of a statement issued outside any transaction: a plain read
 * (`isReadOnlyStatement`) answers its rows from a reader beside the server
 * ([internal ref] D1), on a committed snapshot; anything else, and every statement
 * when there are no readers, runs on the connection as `onConnection` does.
 */
export const routedExecutors = (
  readers: SqliteReaderPool | undefined,
  sql: string,
  arrays: boolean,
  onConnection: SQLiteQueryExecutors<'async'>
): SQLiteQueryExecutors<'async'> => {
  if (readers === undefined || !isReadOnlyStatement(sql)) return onConnection
  const read = onReader(readers, sql)
  return {
    ...onConnection,
    all: (params) => read(params, arrays ? 'values' : 'all'),
    get: (params) => read(params, arrays ? 'first-values' : 'get'),
  }
}
