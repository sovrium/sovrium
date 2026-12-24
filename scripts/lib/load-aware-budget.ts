/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A child-process budget that stretches with machine load.
 *
 * A fixed budget is sized for one machine state. The `Unit Tests` gate's 300 s
 * was ~3.3x the suite's idle wall and ~1.8x its worst contended reading when it
 * was set; on 2026-10-05, with five quality lanes and their agents sharing a
 * 14-core machine at a load average of 34, it TIMED OUT while
 * `bun test:unit` passed standalone (24,760 tests). A timeout reported as a
 * test failure names the wrong culprit — the tests were fine, the machine was
 * busy — so the budget now scales with the one-minute load per core.
 *
 * The factor is `load1 / cores`, floored at 1 (an idle machine keeps the base
 * budget, so a genuine runaway is caught as fast as before) and capped at
 * `maxFactor` (a pathological load average still terminates the run). Read the
 * load once, when the step list is built: the budget a step is given must not
 * change under it.
 *
 * Since 2026-10-06 EVERY fixed-limit step of `[internal ref]`
 * takes its budget from here, not only `Unit Tests`: Prettier and ESLint timed
 * out the same way that day, under the same kind of load, while both passed in
 * isolation. `[internal ref]` holds the step table to it.
 * A timeout under load is still a FAILURE — the budget only stops a busy
 * machine from being reported as a broken gate; re-run when the load drops.
 */

import { availableParallelism, loadavg } from 'node:os'

export interface MachineLoad {
  /** One-minute load average. */
  readonly load1: number
  /** Logical cores. */
  readonly cores: number
}

/** The live machine load (`os.loadavg()[0]`, `os.availableParallelism()`). */
export const readMachineLoad = (): MachineLoad => ({
  load1: loadavg()[0] ?? 0,
  cores: Math.max(1, availableParallelism()),
})

/**
 * A run's load: the reading taken when it starts, and how to take a later one —
 * for a deadline that is re-read when it expires (`lib/drift/deadlines.ts`).
 */
export interface LoadReading {
  readonly atStart: MachineLoad
  readonly reread: () => MachineLoad
}

/**
 * Read the live load now, and live again at each expiry. A load the caller
 * FIXED (a test) is used for both readings, so its deadlines never move.
 */
export const loadReading = (fixed?: MachineLoad): LoadReading =>
  fixed === undefined
    ? { atStart: readMachineLoad(), reread: readMachineLoad }
    : { atStart: fixed, reread: () => fixed }

/** Default ceiling on the stretch: three times the base budget. */
export const DEFAULT_MAX_LOAD_FACTOR = 3

/**
 * Ceiling for the two steps measured to need more than three times their idle
 * budget under contention. On 2026-10-06, at load averages of 34–77 on 14 cores
 * with five lanes running E2E, Prettier took ~1.6 min against a 120 s budget
 * (and a cold `--no-cache` run already needs ~222 s on an IDLE machine) and
 * ESLint ran past its 300 s budget with no upper bound measured, while both
 * passed in isolation. Load 77 on 14 cores is a factor of 5.5, so the default
 * 3x cap would still have ended both runs on load rather than on a finding.
 */
export const FORMATTER_LINTER_MAX_LOAD_FACTOR = 4

/** A budget, plus the reading that produced it — so a timeout can say why. */
export interface LoadAwareBudget {
  /** The budget on an idle machine. */
  readonly idleMs: number
  /** The budget this run gets: `idleMs × factor`, rounded up to the second. */
  readonly ms: number
  /** `clamp(load1 / cores, 1, maxFactor)`. */
  readonly factor: number
  /** Whether `factor` was clipped at `maxFactor`. */
  readonly capped: boolean
  readonly load: MachineLoad
}

/**
 * `idleMs` scaled by `clamp(load1 / cores, 1, maxFactor)`, rounded up to the
 * second so the number printed in a timeout message stays readable.
 */
export const loadAwareBudget = (
  idleMs: number,
  load: MachineLoad,
  maxFactor: number = DEFAULT_MAX_LOAD_FACTOR
): LoadAwareBudget => {
  const perCore = load.cores > 0 ? load.load1 / load.cores : 1
  const stretch = Math.max(1, Number.isFinite(perCore) ? perCore : 1)
  const factor = Math.min(maxFactor, stretch)
  return {
    idleMs,
    ms: Math.ceil((idleMs * factor) / 1000) * 1000,
    factor,
    capped: stretch > maxFactor,
    load,
  }
}

/** The bare number, for callers that need no explanation. */
export const loadAwareBudgetMs = (
  baseMs: number,
  load: MachineLoad,
  maxFactor: number = DEFAULT_MAX_LOAD_FACTOR
): number => loadAwareBudget(baseMs, load, maxFactor).ms

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`

/**
 * `540 s (300 s idle budget × 1.8 at load 25.6 on 14 cores)` — the budget and
 * the reading that produced it. A capped factor says so, because a timeout at
 * the cap is the one case where re-running on a quieter machine may not help.
 */
export const describeBudget = (budget: LoadAwareBudget): string => {
  const cap = budget.capped ? ', capped,' : ''
  const load = Number.isFinite(budget.load.load1) ? budget.load.load1.toFixed(1) : 'unknown'
  return `${seconds(budget.ms)} (${seconds(budget.idleMs)} idle budget × ${budget.factor.toFixed(1)}${cap} at load ${load} on ${budget.load.cores} cores)`
}

/** `ESLint timed out after 540 s (300 s idle budget × 1.8 at load 25.6 on 14 cores)`. */
export const timeoutMessage = (name: string, budget: LoadAwareBudget): string =>
  `${name} timed out after ${describeBudget(budget)}`
