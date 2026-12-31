/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every time limit `bun run quality` sets, in one place.
 *
 * No step of `scripts/quality/check-quality.ts` receives one directly:
 * `stepBudgets` stretches each idle budget by the one-minute load per core
 * (`./load-aware-budget.ts`), because a step that passes in isolation can time
 * out on a busy machine. A timeout under load is still a FAILURE; the stretch
 * only stops a busy machine from being reported as a broken gate. Re-run when
 * the load drops.
 *
 * `scripts/quality/check-quality.test.ts` fails if a millisecond literal
 * appears in `check-quality.ts`, so a new step cannot regress to a fixed
 * number: add its idle budget to `IDLE_BUDGET_MS` and its entry to
 * `stepBudgets`.
 */

import * as Duration from 'effect/Duration'
import { DEPENDENCY_AUDIT_IDLE_MS } from './dependency-audit'
import {
  FORMATTER_LINTER_MAX_LOAD_FACTOR,
  loadAwareBudget,
  readMachineLoad,
} from './load-aware-budget'
import { resolveTscTimeoutMs, resolveTsgoTimeoutMs } from './typescript-check-outcome'
import { resolveUnitWorkers, unitTestArgv } from './unit-test-command'
import type { LoadAwareBudget, MachineLoad } from './load-aware-budget'

/** Every fixed time limit in the pipeline, as its IDLE budget in ms. */
export const IDLE_BUDGET_MS = {
  // `bun fmt --check .` over the whole tree: about a second on 14 cores. It
  // keeps no cache, so there is no cold-cache case to size for; 15 s is the
  // slack for a loaded machine before the load factor stretches it.
  format: 15_000,
  // Sized for a COLD whole-repo lint, not a warm one. "Idle" here means an unloaded machine, NOT an
  // output watchdog: this is a wall-clock limit on the child, so a lint that prints nothing until
  // it ends is timed correctly. A cold lint is the common case, not the edge: `--no-cache` is the
  // pre-merge sanity run, a fresh worktree has no `.eslintcache`, and a plugin upgrade changes
  // ESLint's per-file config hash, so a dependency refresh re-lints every file anyway. With no
  // cache the lint takes about 300 s of wall time. ESLint is one thread, so the cold wall barely
  // shrinks on an idle machine. 900 s is ~3x that wall: a runaway-catcher a hung ESLint still
  // trips, not a target; re-measure the cold wall before touching it.
  eslint: 900_000,
  workflowLint: 30_000,
  // Covers generated-assets (its generators cap at 180s) plus the concurrent
  // group + overhead. The drift checks' OWN per-check deadlines live in
  // `scripts/lib/drift/deadlines.ts` and stretch by the same load factor.
  // `Config Compatibility` (hundreds of CPU-seconds of `validate` children)
  // bounds the concurrent group, with its own cap of 240 s idle (deadlines.ts).
  // The step budget is that cap plus the generators', so the gate is never cut
  // off before the check that is slow can be named.
  drift: 420_000,
  // 60s, not 15s: since the scan reads EVERY tracked file (~14k, a few hundred
  // MB with the design canvases) rather than the ~20 `.env*` templates, it
  // measured 3.5s CPU and 11–13s wall on a busy machine — 15s left no margin.
  committedSecrets: 60_000,
  // 300s, not the 60s default. A TIMEOUT reported as a unit-test failure names
  // the wrong culprit and sends you reading test code that is fine.
  //
  // About three times the suite's idle wall: a runaway-catcher, not a target.
  // The idle number is what to re-measure before touching it again; the ratio,
  // not the absolute, is the contract. CI is NOT covered:
  // `.github/workflows/ci.yml` bounds each `Unit Tests` shard with its own
  // `timeout-minutes`.
  unitTests: 300_000,
  // `--file` mode's single co-located test.
  singleUnitTest: 30_000,
  knip: 30_000,
  // In-process: its budget is the orchestrator margin alone.
  testFilePresence: 0,
  // Smart E2E scales with the selection first, then with load: a flat budget
  // would fit only a tiny selection.
  // Design-system and theming specs boot a real server, and a single
  // heavyweight spec (e.g. specs/cli/building-static.spec.ts) can take ~2.5
  // minutes on its own.
  e2eBase: 180_000,
  e2ePerSpec: 120_000,
  e2eMax: 1_500_000,
} as const

/**
 * The quality `Unit Tests` command: `bun test:unit`'s exactly, built by
 * `./unit-test-command.ts` — `--isolate` (a fresh global and module registry per
 * file) for parity with CI's sharded run, where no file can pass on module state
 * another file left behind, across `--parallel` worker processes. The worker count
 * is read once, from `SOVRIUM_UNIT_WORKERS` or half the cores.
 */
export const UNIT_ARGV: readonly string[] = unitTestArgv(resolveUnitWorkers(process.env))

/**
 * The env the quality `Unit Tests` child runs under: `CI=true`, as every CI
 * runner sets it. Bun changes behaviour under it — merely READING `it.only` /
 * `test.only` throws ".only is disabled in CI environments" — so a local run
 * without it could be green where the CI unit shards are red. Pinned by
 * `quality-budgets.test.ts`, which proves this env reproduces that refusal.
 */
export const UNIT_ENV: Readonly<Record<string, string>> = { CI: 'true' }

/** The quality `Unit Tests` step: {@link UNIT_ARGV} under {@link UNIT_ENV}. */
export const UNIT_COMMAND = { argv: UNIT_ARGV, env: { ...UNIT_ENV } }

/**
 * How much longer the ORCHESTRATOR waits for a step than the step's own command
 * budget.
 *
 * Every step already bounds the child it spawns. This is the outer bound on the
 * STEP — the Effect around the spawn, the report formatting, the journal write —
 * and it exists because the inner budget cannot catch a hang that happens
 * outside the child. It is deliberately the LOOSER of the two, so on a slow
 * command the inner timeout still fires first and still names the command. The
 * margin stretches by the same load factor as the budget it wraps, so that
 * stays true on a busy machine.
 */
export const ORCHESTRATOR_TIMEOUT_MARGIN_MS = 30_000

/** A step's outer deadline: its command budget plus the stretched margin. */
export const stepBudget = (budget: LoadAwareBudget): Duration.Duration =>
  Duration.millis(budget.ms + Math.ceil(ORCHESTRATOR_TIMEOUT_MARGIN_MS * budget.factor))

/** The idle Smart E2E budget for a selection of `specCount` specs. */
export const e2eIdleBudgetMs = (specCount: number): number =>
  Math.min(IDLE_BUDGET_MS.e2eMax, IDLE_BUDGET_MS.e2eBase + specCount * IDLE_BUDGET_MS.e2ePerSpec)

/**
 * Every step's budget for ONE run, from ONE load reading — so a step's outer
 * timeout and its child's timeout are the same number, and the budget a step
 * is given cannot change under it.
 *
 * The formatter and ESLint get a 4x ceiling instead of the default 3x
 * (`FORMATTER_LINTER_MAX_LOAD_FACTOR`, whose comment carries the observation).
 * TypeScript, Effect Diagnostics and Declaration Emit keep their env overrides
 * (`QUALITY_TSC_TIMEOUT_MS`, `QUALITY_TSGO_TIMEOUT_MS`): an override now sets
 * the IDLE budget, which is then stretched like every other.
 */
export const stepBudgets = (load: MachineLoad) => ({
  format: loadAwareBudget(IDLE_BUDGET_MS.format, load, FORMATTER_LINTER_MAX_LOAD_FACTOR),
  eslint: loadAwareBudget(IDLE_BUDGET_MS.eslint, load, FORMATTER_LINTER_MAX_LOAD_FACTOR),
  workflowLint: loadAwareBudget(IDLE_BUDGET_MS.workflowLint, load),
  drift: loadAwareBudget(IDLE_BUDGET_MS.drift, load),
  committedSecrets: loadAwareBudget(IDLE_BUDGET_MS.committedSecrets, load),
  dependencyAudit: loadAwareBudget(DEPENDENCY_AUDIT_IDLE_MS, load),
  typescript: loadAwareBudget(resolveTscTimeoutMs(), load),
  effectDiagnostics: loadAwareBudget(resolveTsgoTimeoutMs(), load),
  declarationEmit: loadAwareBudget(resolveTscTimeoutMs(), load),
  unitTests: loadAwareBudget(IDLE_BUDGET_MS.unitTests, load),
  singleUnitTest: loadAwareBudget(IDLE_BUDGET_MS.singleUnitTest, load),
  knip: loadAwareBudget(IDLE_BUDGET_MS.knip, load),
  testFilePresence: loadAwareBudget(IDLE_BUDGET_MS.testFilePresence, load),
})

export type QualityStepBudgets = ReturnType<typeof stepBudgets>

/** Every step's budget, from the load read NOW. */
export const currentStepBudgets = (): QualityStepBudgets => stepBudgets(readMachineLoad())

/**
 * The Smart E2E budget: the selection-scaled idle budget, stretched by the load
 * read NOW — the steps before it took minutes, and the machine has moved since.
 */
export const e2eStepBudget = (specCount: number): LoadAwareBudget =>
  loadAwareBudget(e2eIdleBudgetMs(specCount), readMachineLoad())

// `check-quality.ts` sits at its line ceiling; one type-import site keeps it there.
export type { LoadAwareBudget } from './load-aware-budget'
