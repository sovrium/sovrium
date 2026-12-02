/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One pool per declared SQL connection, and the state the
 * operator reads of it.
 *
 * The pool is opened on first use, from the address the outbound socket judge
 * returned for the declared host (resolved once per pool), with TLS verifying
 * the declared host's NAME, never the address. It is rebuilt, judging the host
 * afresh, after ten minutes, and a source that failed to connect is marked
 * unavailable: the tables it serves answer at once, without dialling, until the
 * health check (every thirty seconds, run by the layer) reaches it again.
 *
 * Every operation runs on a reserved connection inside its own transaction,
 * read-only for a read, with the operator's statement bound
 * (`SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`) set as its timeout. The engine's own timeout, that bound plus one second, cancels
 * the statement and closes the connection rather than returning it.
 *
 * The log names the connection and the kind of failure, once per change of
 * state: never the host, the user, a password, a statement or a value.
 */

import {
  sourceFailureKindOf,
  SourceRefusedStatement,
  SourceRefusedWrite,
  SourceTimedOut,
  SourceUnavailable,
  type TableSourceError,
  type TableSourceFailureKind,
} from '@/domain/errors/table-source-error'
import { judgeSocketAddress } from '@/infrastructure/egress/socket-address'
import { logInfo, logWarning } from '@/infrastructure/logging/logger'
import { checkColumns, type ColumnRefusals } from './outside-columns'
import { openClient, POOL_LIFETIME_MS, reserveBy, retire } from './sql-source-client'
import { constraintKindOf, toSourceError } from './sql-source-failure'
import { CONNECTION_WAIT_MS, makeSourceGate, type SourceGate } from './sql-source-gate'
import { transact, type CancelBackend, type PoolOperation } from './sql-source-transaction'
import type { ResolvedSqlConnection } from './sql-source-connection'
import type { SourcedTableRef } from '@/application/ports/repositories/tables/table-source'
import type { ReservedSQL, SQL } from 'bun'

/** How long the start waits for one source before it starts without it. */
const START_CHECK_TIMEOUT_MS = 5000

type PoolState =
  | { readonly status: 'closed' }
  | { readonly status: 'open'; readonly client: SQL; readonly builtAt: number }
  | { readonly status: 'unavailable'; readonly kind: TableSourceFailureKind; readonly since: Date }

/** A pool and the tables it serves. */
export interface SourcePool {
  readonly connection: string
  /**
   * Run an operation, or fail with the source's closed union. Never rejects
   * otherwise. `signal` aborts when the caller goes away: the statement in
   * flight is cancelled on the database and its connection discarded.
   */
  readonly run: <T>(
    operation: PoolOperation<T>,
    signal?: AbortSignal
  ) => Promise<T | TableSourceError>
  /** At start: the refusal that stops it, else `undefined` (an unreachable source included). */
  readonly startCheck: () => Promise<string | undefined>
  /** Every thirty seconds: an unavailable source tried again. */
  readonly healthCheck: () => Promise<void>
  /** The type of a table's column as the start read it, or `undefined` before it was read. */
  readonly columnType: (table: string, column: string) => string | undefined
  readonly close: () => Promise<void>
}

const isSourceError = (value: unknown): value is TableSourceError =>
  value instanceof SourceUnavailable ||
  value instanceof SourceTimedOut ||
  value instanceof SourceRefusedStatement ||
  value instanceof SourceRefusedWrite

/** The kind of an unavailable source a failure reads as. */
const unavailableKindOf = (connection: string, error: unknown): TableSourceFailureKind => {
  const read = toSourceError(connection, error, false)
  return read instanceof SourceUnavailable ? read.kind : 'unreachable'
}

/** The operator's log, a parameter so a unit test reads what would be written. */
interface PoolLog {
  readonly warn: typeof logWarning
  readonly info: typeof logInfo
}

/** How a pool judges its host and opens its client: parameters, so a unit test can stand in. */
export interface PoolDialer {
  readonly judge: typeof judgeSocketAddress
  readonly open: (connection: ResolvedSqlConnection, address: string) => SQL
}

/** The live dialer: every address asked of the one outbound socket judge. */
const LIVE_DIALER: PoolDialer = {
  judge: (host, port) => judgeSocketAddress(host, port),
  open: openClient,
}

/** One pool's connection, tables, log and the state it moves through. */
interface Pool {
  readonly connection: ResolvedSqlConnection
  readonly tables: readonly SourcedTableRef[]
  readonly log: PoolLog
  readonly dialer: PoolDialer
  readonly gate: SourceGate
  /** The pool's own state: an imperative cell, held by this module alone. */
  readonly cell: {
    state: PoolState
    refusals: ColumnRefusals | undefined
    /** Each table's column types, by column, as the column check read them. */
    columnTypes: ReadonlyMap<string, ReadonlyMap<string, string>>
    /** The one build of a client in progress: concurrent requests wait for it, never build twice. */
    building: Promise<SQL | SourceUnavailable> | undefined
  }
}

/** Mark the source unavailable, logging only a change of state. */
const markUnavailable = (pool: Pool, kind: TableSourceFailureKind): SourceUnavailable => {
  const { connection, cell, log } = pool
  const previous = cell.state
  if (previous.status === 'open') retire(previous.client)
  if (previous.status !== 'unavailable' || previous.kind !== kind) {
    log.warn(
      `[table-source] connection '${connection.name}' is unavailable (${kind}); its tables answer "source unavailable" until it comes back`,
      { connection: connection.name, kind }
    )
  }
  cell.state = {
    status: 'unavailable',
    kind,
    since: previous.status === 'unavailable' ? previous.since : new Date(),
  }
  return new SourceUnavailable({ connection: connection.name, kind })
}

/** Open the source on `client`, logging its return when it was unavailable. */
const markOpen = (pool: Pool, client: SQL): void => {
  if (pool.cell.state.status === 'unavailable') {
    pool.log.info(`[table-source] connection '${pool.connection.name}' is available again`, {
      connection: pool.connection.name,
    })
  }
  pool.cell.state = { status: 'open', client, builtAt: Date.now() }
}

/** A client toward the host as judged now, or the refusal (marked). */
const build = async (pool: Pool): Promise<SQL | SourceUnavailable> => {
  const judged = await pool.dialer.judge(pool.connection.host, pool.connection.port)
  if (judged.kind === 'refused') return markUnavailable(pool, 'address refused')
  if (judged.kind === 'unresolved') return markUnavailable(pool, 'unreachable')
  return pool.dialer.open(pool.connection, judged.address)
}

/**
 * The one rebuild of the pool's client: the first request that finds it due
 * builds it, every concurrent one waits for that build. The client it replaces
 * is retired: its statements in flight finish, and a reservation it refuses
 * is made again on the new one.
 */
const rebuild = (pool: Pool): Promise<SQL | SourceUnavailable> => {
  const pending = pool.cell.building
  if (pending !== undefined) return pending
  const replaced = pool.cell.state
  const building = build(pool).then((fresh) => {
    if (fresh instanceof SourceUnavailable) return fresh
    if (replaced.status === 'open') retire(replaced.client)
    pool.cell.state = { status: 'open', client: fresh, builtAt: Date.now() }
    return fresh
  })
  pool.cell.building = building
  void building.finally(() => {
    if (pool.cell.building === building) pool.cell.building = undefined
  })
  return building
}

/** The open client, rebuilt (its host judged again) when its ten minutes are up. */
const clientOf = async (pool: Pool): Promise<SQL | SourceUnavailable> => {
  const current = pool.cell.state
  if (current.status === 'unavailable') {
    return new SourceUnavailable({ connection: pool.connection.name, kind: current.kind })
  }
  if (current.status === 'open' && Date.now() - current.builtAt < POOL_LIFETIME_MS) {
    return current.client
  }
  return rebuild(pool)
}

/** The source busy or out of time: answered unavailable, the source NOT marked so. */
const busy = (pool: Pool): SourceUnavailable =>
  new SourceUnavailable({ connection: pool.connection.name, kind: 'unreachable' })

/**
 * A connection reserved from the open client by `deadline`, or the reason none
 * was: the source marked unavailable when it refused, answered unavailable
 * unmarked when it was only busy. A client retired meanwhile is no failure:
 * the reservation is made again on the client that replaced it.
 */
const reserveOn = async (
  pool: Pool,
  deadline: number,
  retried = false
): Promise<ReservedSQL | SourceUnavailable> => {
  const open = await clientOf(pool)
  if (open instanceof SourceUnavailable) return open
  try {
    const reserved = await reserveBy(open, deadline)
    return reserved === 'late' ? busy(pool) : reserved
  } catch (error) {
    const current = pool.cell.state
    const retiredMeanwhile = current.status === 'open' && current.client !== open
    if (retiredMeanwhile && !retried) return reserveOn(pool, deadline, true)
    return markUnavailable(pool, unavailableKindOf(pool.connection.name, error))
  }
}

/** A connection failure changes the source's state; any other is logged once, here. */
const settle = <T>(
  pool: Pool,
  outcome: T | TableSourceError,
  operation: PoolOperation<T>
): T | TableSourceError => {
  if (!isSourceError(outcome)) return outcome
  if (outcome._tag === 'SourceUnavailable') return markUnavailable(pool, outcome.kind)
  if (outcome._tag === 'SourceRefusedWrite') {
    pool.log.warn(
      `[table-source] the source refused a ${operation.operation} on ${operation.table} (${constraintKindOf(outcome.cause)})`,
      { connection: pool.connection.name, table: operation.table }
    )
    return outcome
  }
  pool.log.warn(
    `[table-source] connection '${pool.connection.name}' refused a ${operation.operation} on table '${operation.table}' (${sourceFailureKindOf(outcome)})`,
    { connection: pool.connection.name, table: operation.table }
  )
  return outcome
}

/**
 * The columns of every table the pool serves, read once a connection opens; a
 * table whose columns do not hold its fields answers unavailable alone, the
 * connection's other tables are served. `undefined` when the source could not
 * be reached.
 */
const verify = async (pool: Pool): Promise<ColumnRefusals | undefined> => {
  const reserved = await reserveOn(pool, Date.now() + CONNECTION_WAIT_MS)
  if (reserved instanceof SourceUnavailable) return undefined
  const checked = await transact(pool.connection, reserved, {
    table: '',
    operation: 'column check',
    readOnly: true,
    work: checkColumns(pool.tables),
  })
  if (isSourceError(checked)) {
    if (checked._tag === 'SourceUnavailable') markUnavailable(pool, checked.kind)
    return undefined
  }
  pool.cell.columnTypes = checked.types
  pool.cell.refusals = checked.refusals
  return checked.refusals
}

/**
 * Cancel the statement a backend runs, from another connection of the pool's
 * client (`pg_cancel_backend`, allowed on the source's own backends): the
 * reserved connection is busy running it, and a socket closed under it leaves
 * the backend running until it next writes.
 */
const cancelOn =
  (pool: Pool): CancelBackend =>
  async (backend) => {
    const { state } = pool.cell
    if (state.status !== 'open') return undefined
    return state.client.unsafe('SELECT pg_cancel_backend($1)', [backend])
  }

/** A table the column check refused: answered unavailable, logged as a missing column. */
const refusedTable = (pool: Pool, table: string): SourceRefusedStatement | undefined =>
  pool.cell.refusals?.has(table) === true
    ? new SourceRefusedStatement({ connection: pool.connection.name, kind: 'missing column' })
    : undefined

/**
 * Run one operation: admitted by the gate within the wait bound, on a
 * connection reserved within the same bound, inside its transaction. A request
 * turned away, out of time or gone is answered without marking the source.
 */
const run = async <T>(
  pool: Pool,
  operation: PoolOperation<T>,
  signal?: AbortSignal
): Promise<T | TableSourceError> => {
  if (pool.cell.refusals === undefined && pool.cell.state.status !== 'unavailable') {
    await verify(pool)
  }
  const refused = refusedTable(pool, operation.table)
  if (refused !== undefined) return settle(pool, refused, operation)
  const deadline = Date.now() + CONNECTION_WAIT_MS
  const admitted = await pool.gate.acquire(deadline, signal)
  if (admitted !== 'admitted') return busy(pool)
  try {
    const reserved = await reserveOn(pool, deadline)
    if (reserved instanceof SourceUnavailable) return reserved
    const ending = { ...(signal === undefined ? {} : { signal }), cancelBackend: cancelOn(pool) }
    return settle(pool, await transact(pool.connection, reserved, operation, ending), operation)
  } finally {
    pool.gate.release()
  }
}

const startCheck = async (pool: Pool): Promise<string | undefined> => {
  const late = new Promise<'late'>((resolve) => {
    setTimeout(() => resolve('late'), START_CHECK_TIMEOUT_MS)
  })
  const outcome = await Promise.race([verify(pool), late])
  if (outcome === 'late') {
    markUnavailable(pool, 'unreachable')
    return undefined
  }
  return outcome === undefined ? undefined : [...outcome.values()][0]
}

/** An unavailable source tried again: judged afresh, probed, then its columns checked. */
const healthCheck = async (pool: Pool): Promise<void> => {
  if (pool.cell.state.status !== 'unavailable') return
  const judged = await pool.dialer.judge(pool.connection.host, pool.connection.port)
  if (judged.kind !== 'address') {
    markUnavailable(pool, judged.kind === 'refused' ? 'address refused' : 'unreachable')
    return
  }
  const fresh = pool.dialer.open(pool.connection, judged.address)
  const probe = await fresh.unsafe('SELECT 1').then(
    () => undefined,
    (error: unknown) => unavailableKindOf(pool.connection.name, error)
  )
  if (probe !== undefined) {
    retire(fresh)
    markUnavailable(pool, probe)
    return
  }
  markOpen(pool, fresh)
  if (pool.cell.refusals === undefined) await verify(pool)
}

const close = async (pool: Pool): Promise<void> => {
  const current = pool.cell.state
  pool.cell.state = { status: 'closed' }
  if (current.status === 'open') await current.client.close({ timeout: 5 }).catch(() => undefined)
}

/** The pool of one connection, serving `tables`. */
export const makeSourcePool = (
  connection: ResolvedSqlConnection,
  tables: readonly SourcedTableRef[],
  log: PoolLog = { warn: logWarning, info: logInfo },
  dialer: PoolDialer = LIVE_DIALER
): SourcePool => {
  const pool: Pool = {
    connection,
    tables,
    log,
    dialer,
    gate: makeSourceGate(connection.poolMax),
    cell: {
      state: { status: 'closed' },
      refusals: undefined,
      columnTypes: new Map(),
      building: undefined,
    },
  }
  return {
    connection: connection.name,
    run: (operation, signal) => run(pool, operation, signal),
    startCheck: () => startCheck(pool),
    healthCheck: () => healthCheck(pool),
    columnType: (table, column) => pool.cell.columnTypes.get(table)?.get(column),
    close: () => close(pool),
  }
}
