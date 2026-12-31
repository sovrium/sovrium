/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The machine's load while a measurement runs. A local model shares the CPU
 * and the GPU with whatever else the machine does: a build next door slows
 * every answer, and a request that outlives its timeout reads as the
 * model's failure. So the runner samples the 1-minute load just before and
 * just after each scenario run, prints each sample, and keeps the higher of
 * the two WITH the run (`ScenarioRun.load`): a run replayed from the cache on
 * a quiet machine is still a run made on a loud one. A model with any run
 * above the threshold is "not counted": its numbers are printed and its
 * baseline row says so, never to be compared with a quiet run's.
 */

import { loadavg } from 'node:os'

/** The 1-minute load above which a run is not counted, when none is given. */
export const DEFAULT_LOAD_THRESHOLD = 28

export interface LoadSample {
  /** Where it was taken: `before <scenario> pass <n>` or `after <scenario> pass <n>`. */
  readonly at: string
  readonly load: number
}

/** The 1-minute load average now, to two decimals. */
export const sampleLoad = (at: string): LoadSample => ({
  at,
  load: Math.round((loadavg()[0] ?? 0) * 100) / 100,
})

/** The sample line the runner prints as it goes. */
export const loadLine = (sample: LoadSample): string =>
  `load ${sample.load.toFixed(2)} (${sample.at})`

/** The load a model was measured under, as its baseline row keeps it. */
export interface MeasuredLoad {
  /** False when a run was above the threshold, or its load is not known. */
  readonly counted: boolean
  /** The highest load of any run; `null` when a run kept none (made before loads were kept). */
  readonly highest: number | null
  readonly threshold: number
}

/** The load of a whole measure from the load each run kept. No run is no evidence: not counted. */
export const measuredLoad = (
  loads: ReadonlyArray<number | undefined>,
  threshold: number
): MeasuredLoad => {
  const known = loads.filter((load) => load !== undefined)
  const highest = known.length === 0 || known.length < loads.length ? null : Math.max(...known)
  return { counted: highest !== null && highest <= threshold, highest, threshold }
}

/** The report line: counted, or not counted and why. */
export const loadVerdict = ({ counted, highest, threshold }: MeasuredLoad): string =>
  highest === null
    ? 'load: NOT COUNTED, the load was not recorded for every run'
    : counted
      ? `load: counted (highest ${highest.toFixed(2)}, threshold ${String(threshold)})`
      : `load: NOT COUNTED, highest ${highest.toFixed(2)}, above ${String(threshold)}`
