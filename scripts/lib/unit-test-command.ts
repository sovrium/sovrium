/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE command line the local unit suite runs under: `bun test:unit`
 * (`scripts/dev/unit-run.ts`) and the quality `Unit Tests` step
 * (`scripts/lib/quality-budgets.ts`) both build it here, so the two cannot drift.
 *
 * ## Why parallel
 *
 * A serial `bun test --isolate` keeps one core busy and the others idle. Bun's own
 * `--parallel=N` hands files to N worker processes with work stealing and prints
 * one merged report (each file's output grouped under its name, one summary, one
 * exit code), so no shard has to be hand-partitioned, aggregated or re-printed
 * here.
 *
 * ## `--isolate` is kept, explicitly
 *
 * `--parallel` implies it, and it is spelled anyway: a fresh global and module
 * registry per file is the guarantee CI's shards run under, and the flag on the
 * argv is what `quality-budgets.test.ts` asserts. `--no-isolate` is never passed.
 *
 * ## Why half the cores by default
 *
 * The box is shared with other worktrees' gates and servers. Half the cores is
 * enough to cut the suite to a couple of minutes; the other half stays for
 * whoever else is running. `SOVRIUM_UNIT_WORKERS` (or `--workers N` on
 * `bun test:unit`) overrides it, and `1` gives a single-process run — Bun runs a
 * one-worker `--parallel` in the main process.
 *
 * ## Timings
 *
 * `--timings` + `--update-timings` against a gitignored per-worktree file makes
 * each worker start its slowest file first and cuts worker chunks by recorded
 * duration, so the long tail (the ESLint config tests build a typed program) does
 * not start last. The file only orders work: a missing or stale one changes WHEN a
 * file runs, never WHETHER it runs.
 *
 * ## What this does not touch
 *
 * CI's `TypeCheck & Unit Tests` job keeps its two path-hash shards from
 * `scripts/dev/unit-shards.ts`, with the PostgreSQL lane pinned to shard 1 — it
 * calls `bun test --isolate <files>` itself and never reaches this module. Locally
 * the PostgreSQL-lane files skip unless `RUN_PG_MIGRATION_TESTS` is set, and when it
 * is, each starts its own Testcontainers PostgreSQL on a random port, so running
 * them on different workers is safe.
 */

import { availableParallelism } from 'node:os'

/**
 * The file filters of a run that names no file: Bun's unit files, no Playwright.
 * Bun runs a file that matches ANY filter, so these never go beside a caller's
 * own pattern: they would match every unit file and the pattern would select
 * nothing. A pattern alone is safe, because `bunfig.toml` keeps `*.spec.ts` out.
 */
export const UNIT_TEST_FILTERS = ['.test.ts', '.test.tsx'] as const

/** The `bun test` flags whose value may be the NEXT argument, which is then no file pattern. */
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '-t',
  '--test-name-pattern',
  '--timeout',
  '--rerun-each',
  '--retry',
  '--seed',
  '--shard',
  '--max-concurrency',
  '--parallel-delay',
  '--path-ignore-patterns',
  '--timings',
  '--reporter',
  '--reporter-outfile',
  '--reporter-junit-suites',
  '--coverage-reporter',
  '--coverage-dir',
  '--environment',
  '--globals',
  '-r',
  '--preload',
])

/** Whether the caller chose its own files: a positional pattern, or a list of files. Pure. */
export const namesFiles = (extra: readonly string[]): boolean =>
  extra.some((arg, index) => {
    if (arg === '--files-from' || arg.startsWith('--files-from=')) return true
    return !arg.startsWith('-') && !VALUE_FLAGS.has(extra[index - 1] ?? '')
  })

/** Overrides the worker count for `bun test:unit` and the quality `Unit Tests` step. */
export const UNIT_WORKERS_ENV = 'SOVRIUM_UNIT_WORKERS'

/** Per-file durations Bun reads and rewrites; gitignored (`.cache`), one per worktree. */
export const UNIT_TIMINGS_FILE = '.cache/bun-test-timings.json'

/** Half the cores, at least one. */
export const defaultUnitWorkers = (cores: number = availableParallelism()): number =>
  Math.max(1, Math.floor(cores / 2))

/**
 * The worker count: an explicit flag value first, then {@link UNIT_WORKERS_ENV},
 * then {@link defaultUnitWorkers}. A value that is not a positive integer is
 * REFUSED rather than rounded: `SOVRIUM_UNIT_WORKERS=O` silently becoming the
 * default would hide the typo behind a run that looks normal.
 */
export const resolveUnitWorkers = (
  env: Readonly<Record<string, string | undefined>>,
  flag?: string,
  cores: number = availableParallelism()
): number => {
  const raw = flag ?? env[UNIT_WORKERS_ENV]
  if (raw === undefined || raw.trim() === '') return defaultUnitWorkers(cores)
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(
      `unit worker count must be a positive integer, got ${JSON.stringify(raw)} ` +
        `(from ${flag === undefined ? UNIT_WORKERS_ENV : '--workers'})`
    )
  }
  return parsed
}

/**
 * The full argv: `bun test` across `workers` isolated worker processes, over the
 * files `extra` names, or over every unit file when it names none.
 */
export const unitTestArgv = (workers: number, extra: readonly string[] = []): readonly string[] => [
  'bun',
  'test',
  '--isolate',
  `--parallel=${workers}`,
  `--timings=${UNIT_TIMINGS_FILE}`,
  '--update-timings',
  ...(namesFiles(extra) ? [] : UNIT_TEST_FILTERS),
  ...extra,
]
