/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReaderAnswer, ReaderStart } from './sqlite-reader-protocol'

/**
 * The state of one SQLite reader pool (`sqlite-reader-pool.ts`) and the moves
 * that take a reader out of its count: a read finished, a reader set aside, a
 * set-aside reader closed.
 */

/** What a watch calls once a read's statement has returned, and after each statement of a batch. */
export type ReaderFlightEnd = (() => void) & { readonly progressed?: () => void }

/** What opening a pool takes. */
export type ReaderPoolStart = ReaderStart & {
  readonly limit: number
  readonly statementTimeoutMs?: number
}

/** The read a reader is running. */
export interface Running {
  readonly id: number
  /** Answer its caller, once: rows, or the error it failed or was given up with. */
  readonly settle: (outcome: ReaderAnswer | Error) => void
  /** What the watch calls once the statement has returned, and after each one of a batch. */
  ended: ReaderFlightEnd
  /** Given up while no reader could be set aside: its reader is held until it returns. */
  givenUp: boolean
}

/** Bun's worker, which can hold the process open while it works and let it go once idle. */
export type ReaderWorker = Worker & { readonly ref: () => void; readonly unref: () => void }

export interface Reader {
  readonly worker: ReaderWorker
  current: Running | undefined
}

/** A read waiting for a reader. */
export interface Waiting {
  readonly take: (reader: Reader) => void
  readonly fail: (error: Error) => void
}

/** The pool as it stands: mutation is the point of a pool, held in one place. */
export interface PoolState {
  readonly start: ReaderPoolStart
  closed: boolean
  nextId: number
  active: number
  /** The pool's readers: what `limit` counts. */
  readonly readers: Set<Reader>
  /** Readers taken out of the count, terminated, finishing a read nobody waits for. */
  readonly setAside: Set<Reader>
  idle: readonly Reader[]
  waiting: readonly Waiting[]
}

/** The read on `reader` is over for the pool: it no longer counts, and its statement returned. */
export const finish = (state: PoolState, reader: Reader, running: Running): void => {
  reader.current = undefined
  reader.worker.unref()
  state.active -= 1
  running.ended()
}

/** A set-aside reader closed: its statement returned, so its read stops counting. */
export const closeSetAside = (state: PoolState, reader: Reader): boolean => {
  if (!state.setAside.delete(reader)) return false
  const running = reader.current
  reader.current = undefined
  running?.ended()
  return true
}

/**
 * Take `reader`, running a read nobody waits for, out of the pool's count:
 * set aside, terminated so it closes the moment its statement returns, before
 * its rows are sent. Its caller must already have been answered.
 */
export const setReaderAside = (state: PoolState, reader: Reader): void => {
  state.readers.delete(reader)
  state.active -= 1
  state.setAside.add(reader)
  reader.worker.unref()
  reader.worker.terminate()
}

/** The pool reader held by the oldest read given up while no reader could be set aside. */
export const oldestHeld = (state: PoolState): Reader | undefined =>
  [...state.readers]
    .filter((reader) => reader.current?.givenUp === true)
    .reduce<Reader | undefined>(
      (oldest, reader) =>
        oldest === undefined || (reader.current?.id ?? 0) < (oldest.current?.id ?? 0)
          ? reader
          : oldest,
      undefined
    )
