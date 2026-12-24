/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One SQLite reader: a read-only connection on a thread of its own, running
 * the reads the pool sends it one at a time (`sqlite-reader-pool.ts`).
 *
 * The connection is opened read-write under `PRAGMA query_only`, as
 * `sqlite-reader.ts` does, so it never depends on the WAL sidecars being
 * present and never writes: a statement that would change the database is
 * refused by SQLite itself. Each statement runs in autocommit and is reset
 * once its rows are read, so a reader never holds a snapshot between two
 * reads: a read sees everything committed before it started.
 *
 * A batch ([internal ref] D6) is the one exception: its statements run inside
 * `BEGIN DEFERRED` … `ROLLBACK`, so they all read the snapshot the first one
 * opened, and the transaction ends by rollback whatever happens, so its end
 * never writes. A note follows each statement; the rows travel only in the
 * answer, once every statement has returned. A message that finds the
 * connection still inside a transaction is a defect: the reader closes, and
 * the pool replaces it.
 *
 * Nothing imports this file: it is spawned by URL, and compiled into the
 * binary as an entry point of its own (`scripts/build/build-binary.ts`).
 */

import { workerData } from 'node:worker_threads'
import { Database as BunSqlite } from 'bun:sqlite'
import { applySqlitePragmas } from '../sql/sqlite-pragmas'
import type {
  ReaderAnswer,
  ReaderBatchRequest,
  ReaderClose,
  ReaderFailure,
  ReaderProgress,
  ReaderRequest,
  ReaderStart,
  ReaderStatement,
} from './sqlite-reader-protocol'

/** The worker's side of the message channel. */
interface ReaderPort {
  readonly postMessage: (message: ReaderAnswer | ReaderProgress) => void
  readonly addEventListener: (
    type: 'message',
    listener: (event: Readonly<MessageEvent>) => void
  ) => void
}

// eslint-disable-next-line sovrium/no-double-assertion -- a worker's global scope is its message port; Bun types `globalThis` as the main thread's
const port = globalThis as unknown as ReaderPort

const start = workerData as ReaderStart
const connection = new BunSqlite(start.path, { create: false, readwrite: true })
applySqlitePragmas(connection, { readOnly: true, busyTimeoutMs: start.busyTimeoutMs })
connection.exec('PRAGMA query_only = ON')

/** bun:sqlite's binders take a mutable rest list. */
const bind = (params: readonly unknown[]): never[] => params as never[]

/** The rows of `request`, in the shape it asked for. */
const rowsOf = (request: ReaderStatement): unknown => {
  const statement = connection.query(request.sql)
  const params = bind(request.params)
  switch (request.shape) {
    case 'all':
      return statement.all(...params)
    case 'values':
      return statement.values(...params)
    case 'get':
      return statement.get(...params)
    case 'first-values':
      return statement.values(...params)[0]
  }
}

/** What of `error` can cross the boundary: its name, words and SQLite code. */
const failureOf = (error: unknown): ReaderFailure => {
  const node = (typeof error === 'object' && error !== null ? error : {}) as {
    readonly name?: unknown
    readonly message?: unknown
    readonly code?: unknown
  }
  return {
    name: typeof node.name === 'string' ? node.name : 'Error',
    message: typeof node.message === 'string' ? node.message : String(error),
    ...(typeof node.code === 'string' ? { code: node.code } : {}),
  }
}

const answer = (request: ReaderRequest): ReaderAnswer => {
  try {
    return { id: request.id, ok: true, rows: rowsOf(request) }
  } catch (error) {
    return { id: request.id, ok: false, error: failureOf(error) }
  }
}

/** Every statement of `request` on one snapshot, a note after each; rolled back whatever happens. */
const answerBatch = (request: ReaderBatchRequest): ReaderAnswer => {
  try {
    connection.exec('BEGIN DEFERRED')
    try {
      const rows = request.batch.map((statement, index) => {
        const read = rowsOf(statement)
        port.postMessage({ id: request.id, progress: index + 1 })
        return read
      })
      return { id: request.id, ok: true, rows }
    } finally {
      if (connection.inTransaction) connection.exec('ROLLBACK')
    }
  } catch (error) {
    return { id: request.id, ok: false, error: failureOf(error) }
  }
}

/**
 * Close the connection and end this worker. Bun gives a worker's global scope no
 * `close()`; `process.exit` inside a worker ends that worker alone, and the pool
 * sees its `close` event.
 */
const closeReader = (): void => {
  connection.close()
  process.exit(0)
}

port.addEventListener('message', (event) => {
  const message = event.data as ReaderRequest | ReaderBatchRequest | ReaderClose
  if ('close' in message) return closeReader()
  // A transaction left open would hand the next read an old snapshot: the reader ends instead.
  if (connection.inTransaction) return closeReader()
  port.postMessage('batch' in message ? answerBatch(message) : answer(message))
})
