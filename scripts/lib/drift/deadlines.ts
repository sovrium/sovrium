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
 * 120 s is far above the slowest pure-read check (a few seconds) on purpose:
 * **this is a runaway-catcher, not a target.** A cold CI runner with no warm
 * caches is several times slower than a developer's, and a deadline tuned
 * tightly to a local reading turns a slow-but-correct gate red.
 *
 * To read the current durations, run `bun run scripts/quality/check-drift.ts` and read the
 * per-check `Passed in …` journal lines.
 */
export const DEFAULT_CHECK_TIMEOUT = Duration.seconds(120)

/**
 * Checks that legitimately take longer than the default allows.
 *
 * `Generated Assets Drift` runs the real asset generators under a
 * save→restore cycle; `check-quality.ts` documents their internal cap as 180 s.
 * Its deadline sits just above that so the CHECK reports the timeout by name,
 * rather than the enclosing `Drift Checks` step (420 s idle,
 * `scripts/lib/quality-budgets.ts`) killing the whole gate anonymously — it runs
 * last and alone, after the concurrent group, so 190 s + that group must land
 * inside the step's budget.
 *
 * `Public Changelog Scope Drift` walks the whole range since the last release
 * tag twice with `git log` (`scripts/release/analyze-commits.ts`, which runs the
 * two walks side by side under a 150 s idle budget each), so the default 120 s
 * would leave the check no margin over its own git calls. 170 s sits above the
 * git budget, so a slow walk is reported by the walk. The caps do not add up
 * inside the step (240 s + 190 s > 420 s), and need not: they are
 * runaway-catchers. What the step's 420 s is sized for is the REAL wall, the
 * concurrent group (bounded by this walk and by `Config Compatibility` below)
 * plus the generators; only a check already past its own cap is left for the
 * enclosing step to cut off anonymously.
 *
 * `Config Compatibility` runs one `bun run src/cli/index.ts validate` child per
 * config, six at a time, each loading the CLI's module graph from source (about 1
 * s of CPU). Its idle wall is close to the 120 s default by itself. 240 s puts the
 * loaded cap at 12 min and still ends a genuine hang. Not sped up: a pre-built
 * bundle of the CLI fails to resolve the native and generated-asset imports, and
 * more children would trade starvation for memory pressure (the signal-killed
 * re-run exists for that).
 *
 * `Postgres-Only DDL Gating`, `Skills Reference Drift`, `Docs Link Drift` and
 * `Island Drift` take seconds idle but share the gate's process with the rest
 * of the concurrent group, so under load they wait on it. 180 s puts their cap
 * at 9 min.
 *
 * `Docs Config Fence Drift` is of the same kind. Same 180 s.
 */
const CHECK_TIMEOUT_OVERRIDES: ReadonlyMap<string, Duration.Duration> = new Map([
  ['Generated Assets Drift', Duration.seconds(190)],
  ['Public Changelog Scope Drift', Duration.seconds(170)],
  ['Config Compatibility', Duration.seconds(240)],
  ['Postgres-Only DDL Gating', Duration.seconds(180)],
  ['Skills Reference Drift', Duration.seconds(180)],
  ['Docs Link Drift', Duration.seconds(180)],
  ['Island Drift', Duration.seconds(180)],
  ['Docs Config Fence Drift', Duration.seconds(180)],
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
