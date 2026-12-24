/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { logError } from '@/infrastructure/logging/logger'
import {
  closeSetAside,
  finish,
  oldestHeld,
  setReaderAside,
  type PoolState,
  type Reader,
  type ReaderFlightEnd,
  type ReaderPoolStart,
  type ReaderWorker,
  type Running,
} from './sqlite-reader-pool-state'
import type {
  ReaderAnswer,
  ReaderBatchRequest,
  ReaderClose,
  ReaderProgress,
  ReaderRequest,
  ReaderStart,
  ReaderStatement,
} from './sqlite-reader-protocol'

export type { ReaderFlightEnd, ReaderPoolStart } from './sqlite-reader-pool-state'

/**
 * The SQLite readers of one database file ([internal ref] D1): up to `limit`
 * read-only connections, each on a Bun Worker of its own, that run the reads
 * the server's thread sends them, so a long read no longer holds the thread
 * that answers every other request.
 *
 * A reader is started the first time a read finds none free, and kept for the
 * next read; past `limit`, a read waits for the first reader to come free, in
 * arrival order. A read waiting its turn is asked, when its turn comes, whether
 * it is still wanted (its request may have been abandoned meanwhile) and is
 * never sent when it is not.
 *
 * A running read cannot be stopped ([internal ref] D2 as amended): `bun:sqlite` has no
 * interrupt, and a worker asked to end ends only once its statement returns.
 * So a read given up while it runs (its reader left, its deadline or the
 * statement timeout passed) is answered at once, and its reader is SET ASIDE:
 * taken out of the pool's count, terminated so it closes the moment its
 * statement returns and never sends its rows, and replaced by the next read
 * that needs one. At most `limit` readers are set aside; past that, a read
 * given up keeps its reader until its statement returns, and once every
 * reader of the pool is held that way the pool is `exhausted` (admission then
 * answers a new read busy). When a set-aside reader closes, the oldest read so
 * held takes its slot: set aside in turn, its reader replaced, so no read waits
 * for a read nobody wants. A write never runs on a reader.
 * A batch (`readBatch`, [internal ref] D6) is ONE read, given up and set aside whole, its
 * rows in its answer only; a note after each statement restarts the watch's timer.
 *
 * The pool belongs to the client it was built with (`db-bun.ts`), whose
 * lifetime the `Database` layer's lease owns: closing the client closes every
 * reader, set-aside ones included. Its workers never keep the process alive on
 * their own.
 */

/** What the statement scope says about one read (`sqlite-reader-routing.ts`). */
export interface ReaderWatch {
  /** Asked when the read's turn comes: the refusal that keeps it from being sent, or nothing. */
  readonly refusal: () => Error | undefined
  /**
   * Called when the read is sent, with how to give it up while it runs (its
   * caller is answered that error at once). Returns what to call once its
   * statement has returned, on its reader, set aside or not; its `progressed`,
   * when given, is called after each statement of a batch.
   */
  readonly running: (giveUp: (error: Error) => void) => ReaderFlightEnd
}

/** One read for the pool. */
export type ReaderRead = ReaderStatement

/** The readers' figures, read by the metrics exposition and by admission. */
export interface SqliteReaderFigures {
  /** Reads running on a reader of the pool now. */
  readonly active: number
  /** How many reads may run at once, and how many readers may be set aside. */
  readonly limit: number
  /** Readers set aside, finishing a read nobody waits for. */
  readonly setAside: number
  /** Reads waiting for a reader to free, in arrival order. */
  readonly waiting: number
  /** No reader free or addable: set-aside readers at their cap, every pool reader held by a read given up. */
  readonly exhausted: boolean
}

export interface SqliteReaderPool {
  readonly read: (read: ReaderRead, watch?: ReaderWatch) => Promise<unknown>
  /** Several reads on one snapshot, on one reader: each read's rows, in order, or nothing. */
  readonly readBatch: (batch: readonly ReaderRead[], watch?: ReaderWatch) => Promise<unknown>
  readonly figures: () => SqliteReaderFigures
  /** The statement timeout a read of a request runs under, when the operator set one. */
  readonly statementTimeoutMs: number | undefined
  /** End every reader; reads still waiting fail. Never rejects. */
  readonly close: () => Promise<void>
}

/** How long a closing reader is given to close its connection before it is terminated. */
const CLOSE_GRACE_MS = 1000

/**
 * Where the reader's script is: beside this module in the source tree, at its
 * embedded path inside the compiled binary, where this module's
 * `import.meta.url` is the binary's own (`<root>/<outfile>`).
 */
const readerUrl = (): URL =>
  /\/\$bunfs\/|\/~BUN\//.test(import.meta.url)
    ? new URL('./infrastructure/database/drizzle/sqlite-reader-worker.ts', import.meta.url)
    : new URL('./sqlite-reader-worker.ts', import.meta.url)

/** A failure a reader answered, rebuilt as the error the driver would have thrown. */
const errorOf = (answer: Extract<ReaderAnswer, { readonly ok: false }>): Error =>
  Object.assign(new Error(answer.error.message), {
    name: answer.error.name,
    ...(answer.error.code === undefined ? {} : { code: answer.error.code }),
  })

const closedError = (): Error =>
  new Error('The SQLite readers were closed before the read could run.')

/** Settle the read `reader` is running with `answer`; a set-aside reader's rows go nowhere. */
const settleAnswer = (state: PoolState, reader: Reader, answer: ReaderAnswer): void => {
  const running = reader.current
  if (running === undefined || running.id !== answer.id || state.setAside.has(reader)) return
  finish(state, reader, running)
  running.settle(answer)
  release(state, reader)
}

/** A reader that failed or ended outside a close leaves the pool; its read fails. */
const lose = (state: PoolState, reader: Reader, error: Error): void => {
  if (!state.readers.delete(reader)) return
  state.idle = state.idle.filter((other) => other !== reader)
  const running = reader.current
  if (running !== undefined) {
    finish(state, reader, running)
    running.settle(error)
  }
  if (state.closed) return
  logError('[database] a SQLite reader ended unexpectedly; another takes its place', error)
  serveWaiting(state)
}

/** A set-aside reader closed and freed its slot: the oldest held read takes it, and its reader is replaced. */
const freeSetAsideSlot = (state: PoolState): void => {
  if (state.closed) return
  const held = oldestHeld(state)
  if (held === undefined) return
  setReaderAside(state, held)
  serveWaiting(state)
}

const spawn = (state: PoolState): Reader => {
  const options: Bun.WorkerOptions & { readonly workerData: ReaderStart } = {
    smol: true,
    // An idle reader never keeps the process alive: the client's close ends it.
    ref: false,
    workerData: { path: state.start.path, busyTimeoutMs: state.start.busyTimeoutMs },
  }
  const worker = new Worker(readerUrl(), options) as ReaderWorker
  const reader: Reader = { worker, current: undefined }
  reader.worker.addEventListener('message', (event: Readonly<MessageEvent>) => {
    const message = event.data as ReaderAnswer | ReaderProgress
    if (!('progress' in message)) return settleAnswer(state, reader, message)
    if (reader.current?.id === message.id && !state.setAside.has(reader)) {
      reader.current.ended.progressed?.()
    }
  })
  reader.worker.addEventListener('error', (event: Readonly<ErrorEvent>) => {
    if (state.setAside.has(reader)) return
    lose(state, reader, new Error(`A SQLite reader failed: ${event.message}`))
  })
  reader.worker.addEventListener('close', () => {
    if (closeSetAside(state, reader)) return freeSetAsideSlot(state)
    lose(state, reader, new Error('A SQLite reader ended before it answered.'))
  })
  state.readers.add(reader)
  return reader
}

/** A free reader: an idle one, else a new one while under the limit. */
const freeReader = (state: PoolState): Reader | undefined => {
  const [idle, ...rest] = state.idle
  if (idle !== undefined) {
    state.idle = rest
    return idle
  }
  return state.readers.size < state.start.limit ? spawn(state) : undefined
}

/** Start a reader for the first read waiting, when a lost or set-aside one left room. */
function serveWaiting(state: PoolState): void {
  const [next, ...rest] = state.waiting
  if (next === undefined || state.closed) return
  const reader = freeReader(state)
  if (reader === undefined) return
  state.waiting = rest
  next.take(reader)
}

/** Hand `reader` to the first read waiting, or keep it idle. */
function release(state: PoolState, reader: Reader): void {
  if (!state.readers.has(reader)) return serveWaiting(state)
  const [next, ...rest] = state.waiting
  if (next === undefined) {
    state.idle = [...state.idle, reader]
    return
  }
  state.waiting = rest
  next.take(reader)
}

/**
 * Nobody waits for the read `running` on `reader` any more: its caller is
 * answered `error` at once, and its reader is set aside and replaced, or,
 * with the set-aside readers at their cap, held until the statement returns.
 */
const giveUp = (state: PoolState, reader: Reader, running: Running, error: Error): void => {
  if (reader.current !== running || running.givenUp || state.setAside.has(reader)) return
  running.settle(error)
  if (state.closed) return
  if (state.setAside.size >= state.start.limit) {
    running.givenUp = true
    return
  }
  setReaderAside(state, reader)
  serveWaiting(state)
}

/** What is sent to a reader: one read, or one batch. */
type ReaderSend = Omit<ReaderRequest, 'id'> | Omit<ReaderBatchRequest, 'id'>

/** Run `read` on `reader`, which the read holds until it is answered or given up; refused, it never runs. */
const runOn = (
  state: PoolState,
  reader: Reader,
  read: ReaderSend,
  watch: ReaderWatch | undefined
): Promise<unknown> =>
  new Promise<unknown>((resolve, reject) => {
    const refused = watch?.refusal()
    if (refused !== undefined) {
      release(state, reader)
      reject(refused)
      return
    }
    state.active += 1
    const id = (state.nextId += 1)
    const caller = { settled: false }
    const running: Running = {
      id,
      ended: () => undefined,
      givenUp: false,
      settle: (outcome) => {
        if (caller.settled) return
        caller.settled = true
        if (outcome instanceof Error) reject(outcome)
        else if (outcome.ok) resolve(outcome.rows)
        else reject(errorOf(outcome))
      },
    }
    reader.current = running
    // A read in flight holds the process open, as a statement on a socket does.
    reader.worker.ref()
    reader.worker.postMessage({ id, ...read } satisfies ReaderRequest | ReaderBatchRequest)
    if (watch !== undefined) {
      running.ended = watch.running((error) => giveUp(state, reader, running, error))
    }
  })

/** Run `read` on a free reader, or once one comes free, in arrival order. */
const readOn = (state: PoolState, read: ReaderSend, watch?: ReaderWatch): Promise<unknown> => {
  if (state.closed) return Promise.reject(closedError())
  const reader = freeReader(state)
  if (reader !== undefined) return runOn(state, reader, read, watch)
  return new Promise<unknown>((resolve, reject) => {
    const take = (taken: Reader): void =>
      void runOn(state, taken, read, watch).then(resolve, reject)
    state.waiting = [...state.waiting, { take, fail: reject }]
  })
}

/** Wait for `reader` to close, at most the grace; `ask` it to close first, or terminate it at the grace. */
const end = (reader: Reader, ask: boolean): Promise<void> =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      reader.worker.terminate()
      resolve()
    }, CLOSE_GRACE_MS)
    reader.worker.addEventListener('close', () => {
      clearTimeout(timer)
      resolve()
    })
    if (ask) reader.worker.postMessage({ close: true } satisfies ReaderClose)
  })

/** Whether no reader is free or may be added, and no more may be set aside. */
const exhausted = (state: PoolState): boolean =>
  state.setAside.size >= state.start.limit &&
  state.readers.size >= state.start.limit &&
  [...state.readers].every((reader) => reader.current?.givenUp === true)

/** End every reader, set-aside ones included; reads still waiting, or still running, fail. */
const closePool = async (state: PoolState): Promise<void> => {
  if (state.closed) return
  state.closed = true
  const { waiting } = state
  state.waiting = []
  waiting.forEach((read) => read.fail(closedError()))
  const readers = [...state.readers]
  const setAside = [...state.setAside]
  state.idle = []
  await Promise.all([
    ...readers.map((reader) => end(reader, true)),
    ...setAside.map((reader) => end(reader, false)),
  ])
  readers.forEach((reader) => lose(state, reader, closedError()))
  setAside.forEach((reader) => closeSetAside(state, reader))
}

/**
 * Open the reader pool of the SQLite file at `start.path`, `start.limit`
 * reads at most at once. No reader starts before the first read.
 */
export const openSqliteReaderPool = (start: ReaderPoolStart): SqliteReaderPool => {
  const state: PoolState = {
    start,
    closed: false,
    nextId: 0,
    active: 0,
    readers: new Set(),
    setAside: new Set(),
    idle: [],
    waiting: [],
  }
  return {
    read: (read, watch) => readOn(state, read, watch),
    readBatch: (batch, watch) => readOn(state, { batch }, watch),
    figures: () => ({
      active: state.active,
      limit: start.limit,
      setAside: state.setAside.size,
      waiting: state.waiting.length,
      exhausted: exhausted(state),
    }),
    statementTimeoutMs: start.statementTimeoutMs,
    close: () => closePool(state),
  }
}
