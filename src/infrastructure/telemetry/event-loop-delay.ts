/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The event-loop delay sampler: a timer asked to fire every
 * {@link SAMPLE_INTERVAL_MS}, whose lateness is the delay. Work that holds the
 * main thread (a long synchronous loop, a heap snapshot, the process stopped by
 * its supervisor) holds the timer too, so its next tick reads the whole hold;
 * a measure of CPU time would read nothing while the process was stopped.
 *
 * The delays of the last {@link WINDOW_MS} are kept and read as quantiles. A
 * reading also counts the delay still running (the timer that is late now), so
 * a scrape answered before the late tick ran sees the stall all the same.
 *
 * The timer is a chain of `setTimeout`, so a stall yields ONE late tick rather
 * than a burst, and it is `unref`'d: it never keeps a process alive.
 */

import { DELAY_QUANTILES, type DelayQuantiles } from './runtime-metrics'

/** How often the timer asks to fire. */
const SAMPLE_INTERVAL_MS = 20

/** How far back a reading looks. */
const WINDOW_MS = 60_000

/** A running sampler. */
export interface EventLoopDelaySampler {
  /** The delays of the last minute, in seconds, per quantile. */
  readonly read: () => DelayQuantiles
  /** Stop the timer. */
  readonly stop: () => void
}

/** The value at quantile `q` of ascending `sorted` values (nearest rank); 0 when empty. */
export const quantileOf = (sorted: readonly number[], q: number): number => {
  if (sorted.length === 0) return 0
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)))
  return sorted[rank - 1] ?? 0
}

/**
 * Start sampling. `onTick` runs after each sample (the OTLP push uses it to
 * refresh the registry on its own cadence); it must not throw.
 */
export const startEventLoopDelaySampler = (onTick?: () => void): EventLoopDelaySampler => {
  // A ring of the last minute's ticks: when each ran, and how late.
  const capacity = Math.ceil(WINDOW_MS / SAMPLE_INTERVAL_MS) + 1
  const ranAt = new Float64Array(capacity).fill(Number.NEGATIVE_INFINITY)
  const delays = new Float64Array(capacity)
  const state = { expected: performance.now() + SAMPLE_INTERVAL_MS, next: 0, stopped: false }
  const timers = new Map<'next', ReturnType<typeof setTimeout>>()

  const schedule = (): void => {
    const timer = setTimeout(tick, SAMPLE_INTERVAL_MS)
    ;(timer as { unref?: () => void }).unref?.()
    timers.set('next', timer)
  }

  function tick(): void {
    if (state.stopped) return
    const now = performance.now()
    ranAt[state.next] = now
    delays[state.next] = Math.max(0, now - state.expected)
    state.next = (state.next + 1) % capacity
    state.expected = now + SAMPLE_INTERVAL_MS
    onTick?.()
    schedule()
  }

  schedule()

  return {
    read: () => {
      const now = performance.now()
      const kept = Array.from(delays).filter((_, index) => (ranAt[index] ?? 0) >= now - WINDOW_MS)
      const sorted = [...kept, Math.max(0, now - state.expected)].toSorted((a, b) => a - b)
      return Object.fromEntries(
        DELAY_QUANTILES.map((quantile) => [quantile, quantileOf(sorted, Number(quantile)) / 1000])
      ) as DelayQuantiles
    },
    stop: () => {
      state.stopped = true
      const timer = timers.get('next')
      if (timer !== undefined) clearTimeout(timer)
    },
  }
}
