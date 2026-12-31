/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Playwright's `globalTimeout` — the wall for ONE run, setup and teardown included —
 * chosen per KIND of run, because the three kinds differ by an order of magnitude.
 *
 * | Run                                              | Budget  | Why |
 * |--------------------------------------------------|---------|-----|
 * | CI shard (`CI` set)                              | 55 min  | nested inside the E2E step's 60 min and the job's 75 min caps (`playwright.config.ts`) |
 * | Local full suite (`SOVRIUM_FULL_REGRESSION=1`) | 150 min | the release preflight's unsharded
 *   sweep of the whole `@regression` tier |
 * | `perf:check` of load shapes only (`SOVRIUM_PERF_LOAD_RUN=1`) | 180 min | one `load-*` shape at 100k rows on both engines, one worker |
 * | Every other local run                            | 60 min  | one file, a `--grep`, a domain sweep (≤ 60 spec files) |
 *
 * WHY THE FULL SUITE HAS ITS OWN BUDGET. Unsharded, the whole tier needs about an hour of pure test
 * time on six workers, before setup, teardown and the tail of long storylines, so a 60-minute wall
 * would cut a healthy run. The SAME 60 minutes fits everything else: a domain sweep is capped at 60
 * spec files by `scripts/dev/e2e-run.ts`, and an iteration run is one file.
 *
 * 150 min leaves a margin that fires only on a pathology, with room for a few releases of suite
 * growth. It is a ceiling, not a target: re-measure from the run's own `N passed (Xh)` line and
 * re-tune from that, never from this comment.
 *
 * CI KEEPS ITS 55 MINUTES EVEN WITH THE FULL-SUITE VARIABLE SET. Each shard is its own job and its
 * own Playwright process, so each shard owns a full 55-minute budget (a tenth of the suite); `CI`
 * wins over `SOVRIUM_FULL_REGRESSION` so the nested CI caps can never be inverted by an environment
 * variable.
 */

/** 55 min — one CI shard. Raise only together with the caps of ci.yml's `e2e` job. */
export const CI_GLOBAL_TIMEOUT_MS = 55 * 60_000

/** 150 min — the release preflight's unsharded local `@regression` run. */
export const FULL_REGRESSION_GLOBAL_TIMEOUT_MS = 150 * 60_000

/** 60 min — every other local run (one file, a `--grep`, a domain sweep). */
export const LOCAL_GLOBAL_TIMEOUT_MS = 60 * 60_000

/**
 * 180 min — a `bun run perf:check` run of load shapes only. One load shape at
 * 100k rows on both engines seeds and reads far more than any spec file, and
 * the shapes run on one worker. Set only by `perf-check.ts` (`PERF_LOAD_RUN_ENV`),
 * never by hand; a run with any other shape in it keeps the 60-minute wall.
 */
export const PERF_LOAD_GLOBAL_TIMEOUT_MS = 180 * 60_000

/** The variable `scripts/dev/e2e-run.ts` reads as `FULL_SUITE_ENV`; a unit test holds them equal. */
export const FULL_REGRESSION_ENV = 'SOVRIUM_FULL_REGRESSION'

/** Set to `1` by `perf-check.ts` when every shape of its run is a `load-*` shape. */
export const PERF_LOAD_RUN_ENV = 'SOVRIUM_PERF_LOAD_RUN'

export type SuiteRunKind = 'ci' | 'full-regression' | 'perf-load' | 'local'

export interface SuiteBudget {
  readonly kind: SuiteRunKind
  readonly globalTimeoutMs: number
}

type Env = Readonly<Record<string, string | undefined>>

/** Which budget a run gets, from its environment alone (Playwright reads it at config load). */
export const resolveSuiteBudget = (env: Env): SuiteBudget => {
  if (env['CI']) return { kind: 'ci', globalTimeoutMs: CI_GLOBAL_TIMEOUT_MS }
  if (env[FULL_REGRESSION_ENV] === '1') {
    return { kind: 'full-regression', globalTimeoutMs: FULL_REGRESSION_GLOBAL_TIMEOUT_MS }
  }
  if (env[PERF_LOAD_RUN_ENV] === '1') {
    return { kind: 'perf-load', globalTimeoutMs: PERF_LOAD_GLOBAL_TIMEOUT_MS }
  }
  return { kind: 'local', globalTimeoutMs: LOCAL_GLOBAL_TIMEOUT_MS }
}

/** One line for the head of a run's log, so a timeout is read against the budget it hit. */
export const describeSuiteBudget = (budget: SuiteBudget): string =>
  `[e2e] globalTimeout ${budget.globalTimeoutMs / 1000}s (${budget.globalTimeoutMs / 60_000} min, ${budget.kind} run) — specs/fixtures/suite-budget.ts`
