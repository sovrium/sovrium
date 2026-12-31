/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Working through many rows without holding the server or the database: small
 * transactions, one after the other, with the event loop free between two.
 *
 * On SQLite a transaction runs on the event loop and holds the one writer, so
 * its length is how long a request, and a write from somebody else, waits. How
 * many items make a short one depends on their size and on the machine, so the
 * count follows what the last transaction took.
 *
 * SQLite also copies the pages its log holds back into the database, inside the
 * commit that finds a thousand of them or more. Items spread over a large table
 * change several pages each, so that one commit would pay for every slice before
 * it. The log is therefore copied back after each slice, on a turn of its own:
 * one copy holds the pages of one slice.
 */

import { sql } from 'drizzle-orm'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService, TransactionOn } from './drizzle/layer'

/** What a slice is sized to take. */
const TARGET_MS = 40

/** How many items the first slice holds, before anything was measured. */
const FIRST_SLICE = 25

/** The most items one slice holds. */
const LARGEST_SLICE = 200

/** Let every pending request, timer and answer run before going on. */
export const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/** How many items the next slice holds, from what the last ones took. */
export interface Pace {
  readonly size: () => number
  /** Record that a slice of `count` items took `ms`. */
  readonly took: (count: number, ms: number) => void
}

/** A pace from `first` items a slice, sized to take `targetMs`: less of both for heavy items. */
export const newPace = ({ first = FIRST_SLICE, targetMs = TARGET_MS } = {}): Pace => {
  let size = first
  return {
    size: () => size,
    took: (count, ms) => {
      // At most twice the last one: a slice of light items says little of the next.
      const fitting = Math.floor((count * targetMs) / Math.max(ms, 0.1))
      size = Math.max(1, Math.min(fitting, size * 2, LARGEST_SLICE))
    },
  }
}

/** Run `each` over slices of `items` sized by `pace`, the event loop free between two. */
export const inPacedSlices = async <T>(
  items: readonly T[],
  pace: Pace,
  each: (slice: readonly T[]) => Promise<void>
): Promise<void> => {
  for (let at = 0; at < items.length;) {
    const slice = items.slice(at, at + pace.size())
    await each(slice)
    at += slice.length
    await yieldToEventLoop()
  }
}

/**
 * Copy what SQLite's log holds back into the database, on a turn of its own.
 * Waits for no reader: the pages one still needs are left for the next copy.
 * PostgreSQL does this work beside its clients, so there is nothing to do.
 */
const copyLogBack = async ({ client, dialect }: DatabaseService): Promise<void> => {
  if (!dialect.sql.singleWriter) return
  await yieldToEventLoop()
  await executeRawOn(dialect.kind, client, sql`PRAGMA wal_checkpoint(PASSIVE)`)
}

/**
 * One read-write transaction over `slice`, then its pages copied out of
 * SQLite's log. The transaction's own time, its commit included and the wait
 * for it not, is told to `pace`.
 */
export const pacedTransaction = async <T>(
  database: DatabaseService,
  pace: Pace,
  slice: readonly T[],
  body: (on: TransactionOn, slice: readonly T[]) => Promise<void>
): Promise<void> => {
  let started = performance.now()
  await inReadWriteTransaction(database, async (tx) => {
    started = performance.now()
    await body({ tx, dialect: database.dialect }, slice)
  })
  pace.took(slice.length, performance.now() - started)
  await copyLogBack(database)
}

/**
 * Run `body` over all of `items`, a short transaction for each slice. Rejects
 * when a slice fails: the slices before it stay done.
 */
export const inShortTransactions = <T>(
  database: DatabaseService,
  items: readonly T[],
  body: (on: TransactionOn, slice: readonly T[]) => Promise<void>
): Promise<void> => {
  const pace = newPace()
  return inPacedSlices(items, pace, (slice) => pacedTransaction(database, pace, slice, body))
}
