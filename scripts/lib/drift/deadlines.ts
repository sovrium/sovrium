/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Global Drift Check's per-check deadlines, and the census line naming
 * them. Split out of `scripts/quality/check-drift.ts` (which sits on its
 * `File Size Ceilings` row) when the deadlines started stretching with load;
 * imported by that orchestrator and its test.
 */

import * as Duration from 'effect/Duration'
import { formatDuration } from '@/infrastructure/logging/cli-output'
import { loadAwareBudget, type LoadReading, type MachineLoad } from '../load-aware-budget'

/** The two fields of a registered check a deadline is computed from. */
export interface DeadlinedCheck {
  readonly name: string
  readonly timeout?: Duration.Duration
}

/**
 * Every check's deadline, unless it appears in {@link CHECK_TIMEOUT_OVERRIDES}.
 *
 * Without a per-check deadline, one wedged check hangs the whole gate, the enclosing
 * `Drift Checks` step in `check-quality.ts` kills the child at its own budget, and
 * the report names the gate rather than the check.
 *
 * **It is sized for the wait, not for the work.** Every pure-read check shares one
 * process, so a check that awaits file reads gets a turn only when the checks
 * parsing the whole tree beside it give one up: its elapsed time tends towards the
 * duration of that whole group, however little it does itself. On a four-core
 * CI runner a check that takes 0.3 s alone lasted 2.5 minutes, the longest wait
 * was 3.2 minutes, and the group (`Config Compatibility` aside, which runs in
 * children) was over in 3.7 minutes. 240 s is above that last figure, so no check
 * is cut off for having waited, whichever one it is. The stretch for load below
 * does not cover this case: one busy thread barely moves the load average.
 *
 * It is a runaway-catcher, not a target, and still ends a genuine hang inside
 * the enclosing step's 420 s (`scripts/lib/quality-budgets.ts`), by name. When
 * the group outgrows it, re-measure the group; do not add a row per check.
 *
 * To read the current durations, run `bun run scripts/quality/check-drift.ts` and read the
 * per-check `Passed in …` journal lines.
 */
export const DEFAULT_CHECK_TIMEOUT = Duration.seconds(240)

/**
 * Checks whose deadline comes from their own work rather than from the wait the
 * default is sized for. A row for a check of the concurrent group is never BELOW
 * the default: that would cut the check off for waiting.
 *
 * `Generated Assets Drift` runs the real asset generators under a
 * save→restore cycle; `check-quality.ts` documents their internal cap as 180 s.
 * Its deadline sits just above that so the CHECK reports the timeout by name,
 * rather than the enclosing `Drift Checks` step (420 s idle,
 * `scripts/lib/quality-budgets.ts`) killing the whole gate anonymously — it runs
 * last and alone, after the concurrent group, so 190 s + that group must land
 * inside the step's budget.
 *
 * The caps do not add up inside the step (240 s + 190 s > 420 s), and need not:
 * they are runaway-catchers. What the step's 420 s is sized for is the REAL
 * wall, the concurrent group (bounded by `Config Compatibility` below) plus the
 * generators; only a check already past its own cap is left for the enclosing
 * step to cut off anonymously.
 *
 * `Config Compatibility` runs one `bun run src/cli/index.ts validate` child per
 * config, six at a time, each loading the CLI's module graph from source (about 1
 * s of CPU). Its idle wall is close to 120 s by itself. 240 s puts the loaded cap
 * at 12 min and still ends a genuine hang; the row states that measurement, so it
 * holds if the default moves. Not sped up: a pre-built
 * bundle of the CLI fails to resolve the native and generated-asset imports, and
 * more children would trade starvation for memory pressure (the signal-killed
 * re-run exists for that).
 */
const CHECK_TIMEOUT_OVERRIDES: ReadonlyMap<string, Duration.Duration> = new Map([
  ['Generated Assets Drift', Duration.seconds(190)],
  ['Config Compatibility', Duration.seconds(240)],
])

/** A check's deadline on an idle machine, before any stretch for load. */
const idleTimeoutFor = (check: DeadlinedCheck): Duration.Duration =>
  check.timeout ?? CHECK_TIMEOUT_OVERRIDES.get(check.name) ?? DEFAULT_CHECK_TIMEOUT

/**
 * A check's deadline for THIS run: its idle deadline stretched by
 * `scripts/lib/load-aware-budget.ts`, with the same default cap the enclosing
 * `Drift Checks` step uses (`scripts/lib/quality-budgets.ts`).
 *
 * Both take the same factor: with only the outer step stretched, the inner
 * deadlines would be the first to fire on a contended machine. It also keeps
 * the `Generated Assets Drift` ordering argument above true at any load: 190 s
 * × f still sits inside 420 s × f.
 *
 * **The load is read twice, and the second reading can only lengthen.** The
 * census and each check's starting deadline come from the reading taken when the
 * gate starts; {@link deadlineFor} re-reads it when that deadline expires and
 * extends a check whose machine has since filled up. The reason is CI: when
 * several jobs start at once on one runner, the gate reads the one-minute load
 * average while the siblings are still installing. That average is a damped mean
 * that trails a step change by tens of seconds, so the first reading can say
 * "idle" to a check that is about to be starved. A deadline never moves EARLIER,
 * and the factor's cap bounds it, so a genuine hang still ends at most at
 * `idle × DEFAULT_MAX_LOAD_FACTOR`.
 */
export const timeoutFor = (check: DeadlinedCheck, load: MachineLoad): Duration.Duration => {
  const idle = idleTimeoutFor(check)
  const budget = loadAwareBudget(Duration.toMillis(idle), load)
  // An idle machine keeps the exact declared deadline (the budget helper rounds
  // up to the second, which would turn a sub-second test deadline into one).
  return budget.factor === 1 ? idle : Duration.millis(budget.ms)
}

/**
 * A check's starting deadline, plus the second reading `Step.rearm` takes when
 * it expires (see the load paragraph above). Bounded by the factor's cap, which
 * is what lets the step runner re-arm until the deadline stops growing.
 */
export const deadlineFor = (
  check: DeadlinedCheck,
  load: LoadReading
): { readonly timeout: Duration.Duration; readonly rearm: () => Duration.Duration } => ({
  timeout: timeoutFor(check, load.atStart),
  rearm: () => timeoutFor(check, load.reread()),
})

/** The load an idle machine reports — what the census and tests assume by default. */
export const IDLE_LOAD: MachineLoad = { load1: 0, cores: 1 }

/**
 * One line naming every deadline in force, printed before the run.
 *
 * A gate that can now fail on a budget has to say what the budget IS, or the
 * first timeout reads as a mystery rather than as a policy.
 */
export const renderDeadlineCensus = (
  checks: readonly DeadlinedCheck[],
  load: MachineLoad = IDLE_LOAD
): string => {
  const byTimeout = new Map<number, string[]>()
  for (const check of checks) {
    const ms = Duration.toMillis(timeoutFor(check, load))
    byTimeout.set(ms, [...(byTimeout.get(ms) ?? []), check.name])
  }
  const groups = [...byTimeout.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ms, names]) =>
      names.length > 3
        ? `${names.length} at ${formatDuration(ms)}`
        : `${names.join(', ')} at ${formatDuration(ms)}`
    )
  const { factor } = loadAwareBudget(1000, load)
  const scaled =
    factor > 1
      ? ` (stretched ×${factor.toFixed(1)} for load ${load.load1.toFixed(1)} on ${load.cores} cores)`
      : ''
  return (
    `Deadlines${scaled} — ${groups.join('; ')}. ` +
    'Slowest measured at this concurrency: Generated Assets Drift 7.8s, ' +
    'Docs Link Drift 5.3s, Postgres-Only DDL Gating 5.0s.'
  )
}
