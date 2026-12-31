/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds a table source holds its callers to, while they wait and while
 * rows arrive.
 *
 *   - The gate: at most `pool.max` statements of one source run at once, and
 *     at most four times as many requests wait for one of them, each at most
 *     until its deadline; the rest are turned away at once. A request turned
 *     away or out of time is answered "source unavailable" without the source
 *     being marked so: a busy source is not a broken one.
 *   - The byte budget: the database refuses a row over 1 MiB or a page past
 *     64 MiB before sending it (`postgres-statements.ts`); rows are counted
 *     again as they arrive, the engine's own backstop.
 */

/** How long a request waits for a connection of its source. */
export const CONNECTION_WAIT_MS = 5000

/** How many requests may wait per statement the source may run at once. */
const WAITERS_PER_SLOT = 4

/** Why a request was not admitted to run a statement. */
export type GateRefusal = 'busy' | 'late' | 'gone'

/** The admission of one source's statements. */
export interface SourceGate {
  /**
   * Admit one statement, waiting at most until `deadline` (epoch ms), or give
   * up when `signal` aborts. `release` must be called once per admission.
   */
  readonly acquire: (deadline: number, signal?: AbortSignal) => Promise<'admitted' | GateRefusal>
  readonly release: () => void
  /** Statements running and requests waiting, for a reader of the gate. */
  readonly load: () => { readonly running: number; readonly waiting: number }
}

/** A waiting request: what admits it, and what gives up on it. */
interface Waiter {
  readonly admit: () => void
}

/** The gate of a source whose pool runs `max` statements at once. */
export const makeSourceGate = (max: number): SourceGate => {
  const state: { running: number; waiting: readonly Waiter[] } = { running: 0, waiting: [] }
  const release = (): void => {
    const [next, ...rest] = state.waiting
    state.waiting = rest
    if (next === undefined) state.running = Math.max(0, state.running - 1)
    else next.admit()
  }
  const acquire = (deadline: number, signal?: AbortSignal) => {
    if (signal?.aborted === true) return Promise.resolve('gone' as const)
    if (state.running < max) {
      state.running += 1
      return Promise.resolve('admitted' as const)
    }
    if (state.waiting.length >= max * WAITERS_PER_SLOT) return Promise.resolve('busy' as const)
    return new Promise<'admitted' | GateRefusal>((resolve) => {
      const leave = (refusal: GateRefusal) => {
        if (!state.waiting.includes(waiter)) return
        state.waiting = state.waiting.filter((other) => other !== waiter)
        clearTimeout(timer)
        resolve(refusal)
      }
      const waiter: Waiter = {
        admit: () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve('admitted')
        },
      }
      const onAbort = () => leave('gone')
      const timer = setTimeout(() => leave('late'), Math.max(0, deadline - Date.now()))
      signal?.addEventListener('abort', onAbort, { once: true })
      state.waiting = [...state.waiting, waiter]
    })
  }
  return {
    acquire,
    release,
    load: () => ({ running: state.running, waiting: state.waiting.length }),
  }
}

/** A row larger than this is refused as over the limit. */
export const MAX_ROW_BYTES = 1024 * 1024

/** A page larger than this is refused as over the limit. */
export const MAX_PAGE_BYTES = 64 * 1024 * 1024

/** The size a row takes once encoded, the measure of the limits. */
export const encodedBytes = (value: unknown): number =>
  Buffer.byteLength(
    JSON.stringify(value, (_key, inner: unknown) =>
      typeof inner === 'bigint' ? inner.toString() : inner
    ) ?? ''
  )

/** The bytes one read has taken so far; `over` once a row or the page passed its bound. */
export interface ByteBudget {
  readonly spent: number
  readonly over: boolean
}

/** A read that has taken nothing yet. */
export const FRESH_BUDGET: ByteBudget = { spent: 0, over: false }

/** `budget` after a batch of rows arrived: over at the first row past a bound. */
export const spendOn = (budget: ByteBudget, rows: readonly unknown[]): ByteBudget =>
  rows.reduce<ByteBudget>((current, row) => {
    if (current.over) return current
    const size = encodedBytes(row)
    const spent = current.spent + size
    return { spent, over: size > MAX_ROW_BYTES || spent > MAX_PAGE_BYTES }
  }, budget)
