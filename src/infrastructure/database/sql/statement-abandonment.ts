/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { Effect, Fiber } from 'effect'
import {
  isQueryCanceledByDatabase,
  StatementStoppedError,
  type StatementStopReason,
} from '@/domain/errors/statement-stopped-error'
import { beginDbWork } from '@/infrastructure/telemetry/db-query-counter'
import { onlySteers, plainlyReads } from './own-write-statements'

/**
 * WHAT HAPPENS TO THE STATEMENTS OF A REQUEST NOBODY WAITS FOR ANY MORE.
 *
 * A request carries a statement scope (opened by the request middleware,
 * `server/middleware/statement-abandonment.ts`), and every statement the
 * request sends through the gated client (`own-write-admission.ts`) or the
 * SQLite connection gate (`sqlite-serialized-client.ts`) reads it. The scope
 * is abandoned for one of two reasons:
 *
 *  - **`left`**: the reader of a read request closed its connection. Only a
 *    read request is abandoned for it: a request that writes keeps its
 *    statements whatever its reader does.
 *  - **`deadline`**: the request outlived its deadline and was answered `504`.
 *    That is the default statement timeout of a request: it applies unless the
 *    operator set `DATABASE_STATEMENT_TIMEOUT_MS`, which the database applies
 *    itself, shorter or longer.
 *
 * A request served in process for another one (a read of `POST /api/reads`, a
 * page's own reads) is abandoned with it, under its own rules.
 *
 * Once abandoned, and only while none of the request's writes went out:
 *
 *  - a read not yet sent is never sent (it fails with
 *    {@link StatementStoppedError});
 *  - a read running on PostgreSQL is cancelled: the driver sends a cancel
 *    request and the backend stops it;
 *  - a request whose reader left has its program interrupted
 *    ({@link StatementScope.interrupt}), so nothing more is computed for nobody.
 *
 * **A write is never touched, and neither is anything after it**: once a
 * statement that may change something went out for the request (a row, a
 * sequence, a lock held past its statement), none of the request's statements
 * is stopped any more, so what a write starts after it (its generations, its
 * automations, its answer) is never cut half way. Work that outlives the
 * request (a background run) runs outside any scope
 * ({@link outsideStatementScope}); work several readers wait on stops only
 * once all of them left (`shared-statement-work.ts`).
 *
 * On SQLite a write runs synchronously on the server's thread and a read on a
 * reader of its own (`drizzle/sqlite-reader-pool.ts`); neither can be stopped
 * once started, so a read still waiting its turn is dropped, and a running read
 * is answered at once while its reader is set aside to finish it. Statements
 * still running after their request was abandoned are counted until they
 * return, on both engines ({@link statementFigures}).
 *
 * Why `AsyncLocalStorage`: the driver is reached through drizzle, whose calls
 * carry no request. The box is the one mechanism that reaches both the request
 * edge and the driver call, exactly as the per-request statement count does
 * (`telemetry/db-query-counter.ts`). Its figures are process-wide for the same
 * reason: they are read by the exposition, never held as a resource.
 */

/** What a request's statements read of their request. */
export interface StatementScope {
  /** Aborted, with its {@link StatementStopReason}, when the request was abandoned. */
  readonly statements: AbortSignal
  /** Aborted when the reader left before any write of the request went out. */
  readonly interrupt: AbortSignal
  /** Aborted, for either reason, when the request was abandoned before any of its writes went out. */
  readonly abandoned: AbortSignal
}

/** The scope as its request holds it. */
export interface ScopeState {
  readonly readRequest: boolean
  readonly deadlineStops: boolean
  readonly statements: AbortController
  readonly interrupt: AbortController
  readonly abandoned: AbortController
  /** Whether a statement that may change something went out for the request. */
  writeStarted: boolean
  /** Stops following the request this one was served in process for. */
  unfollow: () => void
}

/** Whether the statements of one transaction have begun to write. */
export interface TransactionWrites {
  writing?: boolean
}

const storage = new AsyncLocalStorage<ScopeState>()

/**
 * Figures of the whole process, read by the metrics exposition before each
 * scrape (`telemetry/runtime-metrics.ts`): how many statements are still
 * running although their request was abandoned, and how many statements were
 * stopped for time since the process started.
 */
const figures = { abandonedRunning: 0, timeouts: 0 }

/** The statement figures of the process (see `figures`). */
export const statementFigures = (): {
  readonly abandonedRunning: number
  readonly timeouts: number
} => ({ ...figures })

/** What a request needs to say to open its scope. */
export interface StatementScopeOptions {
  /** A read request: its statements stop when its reader leaves. */
  readonly readRequest: boolean
  /** Whether its deadline stops its statements (no `DATABASE_STATEMENT_TIMEOUT_MS`). */
  readonly deadlineStops: boolean
}

/**
 * Abandon `scope` for `reason`, when that reason abandons it: `left` only for
 * a read request, `deadline` only when no statement timeout of the operator's
 * applies, unless the request was `answered` in its place (the idle guard's
 * `503`): nobody receives its reads then, whatever the operator set. The program
 * is interrupted only for `left`, and only while no write has gone out.
 */
export const stopStatements = (
  scope: ScopeState,
  reason: StatementStopReason,
  answered = false
): void => {
  if (!(reason === 'left' ? scope.readRequest : scope.deadlineStops || answered)) return
  if (!scope.statements.signal.aborted) scope.statements.abort(reason)
  if (scope.writeStarted) return
  if (!scope.abandoned.signal.aborted) scope.abandoned.abort(reason)
  if (reason === 'left' && !scope.interrupt.signal.aborted) scope.interrupt.abort(reason)
}

/** Why `scope` was abandoned, if it was. */
export const stopReasonOf = (scope: ScopeState): StatementStopReason | undefined =>
  scope.statements.signal.aborted
    ? (scope.statements.signal.reason as StatementStopReason)
    : undefined

/**
 * A request served in process for `parent` is abandoned when `parent` is,
 * under its own rules, unless `parent` had begun to write: its work then goes
 * on, and needs what it asked for.
 */
const follow = (child: ScopeState, parent: ScopeState | undefined): (() => void) => {
  if (parent === undefined) return () => undefined
  // The parent's own rules decided its stop: the child, of the same server, follows it.
  const abandon = (): void => {
    const reason = stopReasonOf(parent)
    if (reason !== undefined && !parent.writeStarted) stopStatements(child, reason, true)
  }
  if (parent.statements.signal.aborted) {
    abandon()
    return () => undefined
  }
  parent.statements.signal.addEventListener('abort', abandon, { once: true })
  return () => parent.statements.signal.removeEventListener('abort', abandon)
}

/**
 * Open a request's statement scope; run the request with
 * {@link runInStatementScope}, and close it with {@link closeStatementScope}.
 * Opened under another request's scope (a request served in process for it),
 * it follows that request.
 */
export const openStatementScope = (options: StatementScopeOptions): ScopeState => {
  const scope: ScopeState = {
    readRequest: options.readRequest,
    deadlineStops: options.deadlineStops,
    statements: new AbortController(),
    interrupt: new AbortController(),
    abandoned: new AbortController(),
    writeStarted: false,
    unfollow: () => undefined,
  }
  scope.unfollow = follow(scope, storage.getStore())
  return scope
}

/** End what `scope` holds of another request, once its own request is answered. */
export const closeStatementScope = (scope: ScopeState): void => scope.unfollow()

/** Run `body` with `scope` as the statement scope of everything it sends. */
export const runInStatementScope = <A>(scope: ScopeState, body: () => A): A =>
  storage.run(scope, body)

/** The scope of the request being served, as it holds it, if any. */
export const servedScope = (): ScopeState | undefined => storage.getStore()

/** Run `body`, and what it starts, under no request's scope. */
export const underNoScope = <A>(body: () => A): A => storage.exit(body)

/**
 * Run `effect` outside any request's statement scope: for work that outlives
 * the request that started it (a background run, a delivery), which neither
 * its reader leaving nor its deadline may stop. The effect runs on the
 * caller's services and spans; interrupting the caller interrupts it and waits
 * for its finalizers. A fiber keeps the box current when it STARTED, hence
 * the fork, as in `withDbCostBox` (`telemetry/db-query-counter.ts`).
 */
export const outsideStatementScope = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.context<R>(), (services) =>
    storage.getStore() === undefined
      ? effect
      : Effect.callback<A, E>((resume) => {
          const fiber = storage.exit(() => Effect.runForkWith(services)(effect))
          fiber.addObserver(resume)
          return Fiber.interrupt(fiber)
        })
  )

/** Abandon the statements of the request being served, at its deadline. */
export const stopStatementsAtDeadline = (): void => {
  const state = storage.getStore()
  if (state !== undefined) stopStatements(state, 'deadline')
}

/** The statement scope of the request being served, if any. */
export const currentStatementScope = (): StatementScope | undefined => {
  const state = storage.getStore()
  if (state === undefined) return undefined
  const { statements, interrupt, abandoned } = state
  return { statements: statements.signal, interrupt: interrupt.signal, abandoned: abandoned.signal }
}

/** A driver query: lazy until awaited, its rows askable as arrays, cancellable. */
interface DriverQuery extends PromiseLike<unknown> {
  readonly values: () => PromiseLike<unknown>
  readonly cancel?: () => unknown
}

/** What a statement is, for the scope: whether it may be cancelled, whether it writes. */
interface StatementKind {
  readonly reads: boolean
  readonly writes: boolean
  readonly transaction: TransactionWrites | undefined
}

/** What `statement` is: a plain read, a write (anything that neither reads nor only steers). */
const kindOf = (statement: string, transaction?: TransactionWrites): StatementKind => {
  const reads = plainlyReads(statement)
  return { reads, writes: !reads && !onlySteers(statement), transaction }
}

/**
 * Whether a statement of `kind` may be stopped now: a plain read, of a request
 * none of whose writes has gone out, outside a transaction that wrote. Asked
 * again when the request is abandoned: a write of the same request may have
 * gone out in between.
 */
const mayStop = (scope: ScopeState, kind: StatementKind): boolean =>
  kind.reads && !scope.writeStarted && kind.transaction?.writing !== true

/** Note that a statement of `kind` goes out for `scope`: a write ends every stop of the request. */
const noteSent = (scope: ScopeState, kind: StatementKind): void => {
  if (!kind.writes) return
  scope.writeStarted = true
  if (kind.transaction !== undefined) kind.transaction.writing = true
}

/**
 * Count a statement stopped for time: cancelled at the request's deadline, or
 * stopped by the database itself (its `statement_timeout`) although the engine
 * never asked: told apart by who asked, never by the words of the error,
 * which follow the server's language.
 */
const noteIfTimedOut = (
  error: unknown,
  flight: { readonly cancelledByDeadline: boolean; readonly cancelAsked: boolean }
): void => {
  const byDatabase = !flight.cancelAsked && isQueryCanceledByDatabase(error)
  if (flight.cancelledByDeadline || byDatabase) figures.timeouts += 1
}

/**
 * Send the statement `run` builds under `scope`: refused before it starts when
 * it is a read of an abandoned request, cancelled when the request is
 * abandoned while it runs, and counted while it runs on after its request was
 * abandoned.
 */
const sendUnder = (
  scope: ScopeState,
  kind: StatementKind,
  run: () => DriverQuery,
  pick: (query: DriverQuery) => PromiseLike<unknown>
): Promise<unknown> => {
  const stopped = stopReasonOf(scope)
  if (stopped !== undefined && mayStop(scope, kind)) {
    if (stopped === 'deadline') figures.timeouts += 1
    return Promise.reject(new StatementStoppedError(stopped))
  }
  noteSent(scope, kind)
  const endWork = beginDbWork()
  const query = run()
  const flight = { runningAfterAbandon: false, cancelledByDeadline: false, cancelAsked: false }
  const onStop = (): void => {
    flight.runningAfterAbandon = true
    figures.abandonedRunning += 1
    if (!mayStop(scope, kind)) return
    flight.cancelAsked = true
    flight.cancelledByDeadline = stopReasonOf(scope) === 'deadline'
    query.cancel?.()
  }
  if (stopped === undefined)
    scope.statements.signal.addEventListener('abort', onStop, { once: true })
  else onStop()
  const settle = (): void => {
    endWork()
    scope.statements.signal.removeEventListener('abort', onStop)
    if (flight.runningAfterAbandon) figures.abandonedRunning -= 1
  }
  return Promise.resolve(pick(query)).then(
    (value) => {
      settle()
      return value
    },
    (error: unknown) => {
      settle()
      noteIfTimedOut(error, flight)
      throw error
    }
  )
}

/**
 * The statement `run` builds, sent under the scope of the request being
 * served: `run` itself outside any request, else a lazy query with the
 * driver's own surface (awaited for its rows, `.values()` for arrays) that
 * nothing sends until it is awaited. `transaction` is the transaction the
 * statement belongs to, when it does.
 */
export const abandonableStatement = <Q extends DriverQuery>(
  statement: string,
  run: () => Q,
  transaction?: TransactionWrites
): (() => Q | DriverQuery) => {
  const scope = storage.getStore()
  if (scope === undefined) return run
  const kind = kindOf(statement, transaction)
  return () => {
    const memo: { rows?: Promise<unknown>; values?: Promise<unknown> } = {}
    const rows = (): Promise<unknown> => (memo.rows ??= sendUnder(scope, kind, run, (q) => q))
    return {
      values: () => (memo.values ??= sendUnder(scope, kind, run, (q) => q.values())),
      then: <A, B>(
        onFulfilled?: ((value: unknown) => A | PromiseLike<A>) | null,
        onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null
      ) => rows().then(onFulfilled, onRejected),
    }
  }
}

/**
 * A SQLite statement of the request being served, issued: a write ends every
 * stop of the request; a read waiting at the connection gate is asked, when
 * its turn comes, whether it is still wanted (the refusal answered then, or
 * nothing). Inside a transaction a statement is never queued, so never asked.
 */
export const queuedStatementRefusal = (
  statement: string
): (() => StatementStoppedError | undefined) | undefined => {
  const scope = storage.getStore()
  if (scope === undefined) return undefined
  const kind = kindOf(statement)
  noteSent(scope, kind)
  if (!kind.reads) return undefined
  return () => {
    const stopped = stopReasonOf(scope)
    if (stopped === undefined || !mayStop(scope, kind)) return undefined
    if (stopped === 'deadline') figures.timeouts += 1
    return new StatementStoppedError(stopped)
  }
}

/**
 * The figures a statement run beside the server moves itself (a read on a
 * SQLite reader, `drizzle/sqlite-reader-routing.ts`): one more running for
 * nobody, one fewer once it has returned, one more stopped for time.
 */
export const statementFigureMoves = {
  abandonedStarted: (): void => {
    figures.abandonedRunning += 1
  },
  abandonedEnded: (): void => {
    figures.abandonedRunning -= 1
  },
  timedOut: (): void => {
    figures.timeouts += 1
  },
} as const
