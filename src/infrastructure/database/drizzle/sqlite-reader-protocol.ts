/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The messages between the server's thread and one SQLite reader
 * (`sqlite-reader-pool.ts` and `sqlite-reader-worker.ts`). Rows cross the
 * boundary by structured clone: SQLite answers numbers, strings, `null` and
 * byte arrays, all of which survive it unchanged.
 */

/** How a read wants its rows: objects, arrays, or the first of either. */
export type ReaderShape = 'all' | 'values' | 'get' | 'first-values'

/** What a reader opens, given once as its `workerData`. */
export interface ReaderStart {
  readonly path: string
  readonly busyTimeoutMs: number
}

/** One read sent to a reader. */
export interface ReaderRequest {
  readonly id: number
  readonly sql: string
  readonly params: readonly unknown[]
  readonly shape: ReaderShape
}

/** One statement of a batch: its text, its bound values, the shape of its rows. */
export type ReaderStatement = Omit<ReaderRequest, 'id'>

/**
 * Several reads on ONE snapshot ([internal ref] D6): the reader runs `BEGIN DEFERRED`,
 * each statement in order, then `ROLLBACK`, posting a {@link ReaderProgress}
 * after each statement and answering every statement's rows, in order, in one
 * {@link ReaderAnswer} at the end, never before.
 */
export interface ReaderBatchRequest {
  readonly id: number
  readonly batch: readonly ReaderStatement[]
}

/** Posted by a reader after each statement of a batch: `done` of them have returned. */
export interface ReaderProgress {
  readonly id: number
  readonly progress: number
}

/** The error a read failed with, as far as it can cross the boundary. */
export interface ReaderFailure {
  readonly name: string
  readonly message: string
  readonly code?: string
}

/** A reader's answer to one read, or to one batch (its rows: each statement's, in order). */
export type ReaderAnswer =
  | { readonly id: number; readonly ok: true; readonly rows: unknown }
  | { readonly id: number; readonly ok: false; readonly error: ReaderFailure }

/** Sent to a reader to close its connection and end. */
export interface ReaderClose {
  readonly close: true
}
