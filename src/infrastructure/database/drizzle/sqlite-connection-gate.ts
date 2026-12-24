/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The gate of the one shared SQLite connection: statements outside a
 * transaction wait while a transaction holds it, transactions take it one at a
 * time (`sqlite-serialized-client.ts` says why). It counts what waits, read by
 * a scrape (`db.sqlite.gate.waiting`).
 */

import { beginDbWork, timedDbWork } from '@/infrastructure/telemetry/db-query-counter'

/**
 * Admits one synchronous statement, now or once the connection is free. A
 * statement given a `refusal` asks it when its turn comes, and is never started
 * when it answers one: a read whose request was abandoned while it waited
 * (`statement-abandonment.ts`). One that has started runs to its end:
 * `bun:sqlite` cannot stop it.
 */
export type Admit = <A>(run: () => A, refusal?: () => Error | undefined) => Promise<A>

/** The serialisation point of one SQLite connection. */
export interface SqliteConnectionGate {
  /** Run a statement issued outside any transaction. */
  readonly admit: Admit
  /** Run `body` while holding the connection alone. */
  readonly exclusive: <A>(body: () => Promise<A>) => Promise<A>
  /** The statements and transactions waiting for the connection now, and the most at once. */
  readonly figures: () => SqliteGateFigures
}

/** What waits at the gate now, and the most that ever waited at once. */
export interface SqliteGateFigures {
  readonly waiting: number
  readonly peak: number
}

/** Run a synchronous thunk, reporting a throw as a rejection rather than a throw. */
export const settle = <A>(run: () => A): Promise<A> => new Promise<A>((resolve) => resolve(run()))

/** Run a statement, unless it is refused when its turn comes: then it never starts. */
const start = <A>(run: () => A, refusal: (() => Error | undefined) | undefined): Promise<A> => {
  const refused = refusal?.()
  return refused === undefined ? settle(run) : Promise.reject(refused)
}

/** A transaction holding the connection, timed as database work of its request. */
const asDbWork = async <A>(body: () => Promise<A>): Promise<A> => {
  const endWork = beginDbWork()
  try {
    return await body()
  } finally {
    endWork()
  }
}

/**
 * `gate`, its statements and transactions timed as database work of the
 * request that SENT them (`Server-Timing`'s `db`), even when another request's
 * release runs a statement that waited.
 */
const timedGate = (gate: SqliteConnectionGate): SqliteConnectionGate => ({
  admit: (run, drop) => gate.admit(timedDbWork(run), drop),
  exclusive: (body) => gate.exclusive(() => asDbWork(body)),
  figures: gate.figures,
})

/** The gate's queue, and the most waiters it held at once (`db.sqlite.gate.waiting.peak`). */
interface GateState {
  readonly held: boolean
  readonly waiters: readonly (() => void)[]
  readonly peak: number
}

/**
 * Build the gate for one connection.
 *
 * The queue holds wake-up callbacks in arrival order. Releasing the gate drains
 * it: a waiting statement runs on the spot (it does not hold the gate), and the
 * first waiting transaction takes the gate and stops the drain.
 */
export const makeSqliteConnectionGate = (): SqliteConnectionGate => {
  let state: GateState = { held: false, waiters: [], peak: 0 }

  const enqueue = (waiter: () => void): void => {
    const waiters = [...state.waiters, waiter]
    state = { ...state, waiters, peak: Math.max(state.peak, waiters.length) }
  }

  const drain = (): void => {
    const [next, ...rest] = state.waiters
    if (state.held || next === undefined) return
    state = { ...state, waiters: rest }

    next()

    drain()
  }

  const take = (): void => {
    state = { ...state, held: true }
  }

  const admit: Admit = (run, drop) =>
    state.held
      ? new Promise((resolve, reject) => enqueue(() => void start(run, drop).then(resolve, reject)))
      : start(run, drop)

  const acquire = (): Promise<void> => {
    if (!state.held) {
      take()
      return Promise.resolve()
    }
    // The gate is taken INSIDE the wake-up, so the drain stops behind it.
    return new Promise<void>((resolve) =>
      enqueue(() => {
        take()
        resolve()
      })
    )
  }

  const release = (): void => {
    state = { ...state, held: false }
    drain()
  }

  return timedGate({
    admit,
    figures: () => ({ waiting: state.waiters.length, peak: state.peak }),
    exclusive: async (body) => {
      await acquire()
      try {
        return await body()
      } finally {
        release()
      }
    },
  })
}
