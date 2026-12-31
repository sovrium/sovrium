/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run perf:check` — the performance check of the engine's data loading.
 *
 *   bun run perf:check [--counts|--timed] [--shape <name>] [--dialects sqlite,postgres]
 *                      [--source] [--out <dir>] [--no-budgets] [--wait]
 *                      [--load-max <n>] [--same-account] [--people-roles <a,b>] [--pool-max <n>]
 *                      [--reference-machine]
 *
 * WHAT IT DOES
 * ------------
 * 1. Makes sure the compiled binary is current (`build:binary:ensure`), unless
 *    `--source`: every reported number comes from the binary (ADR-047 D3), and
 *    a source run is labelled as such in every row.
 * 2. Runs the `@perf` specs of the chosen shapes (`specs/perf/`, the Playwright
 *    project `perf`) through the E2E wrapper, which takes the machine-wide
 *    lock for them: a measurement sharing the machine with a quality run or a
 *    sweep measures that run. `--wait` queues instead of refusing.
 * 3. Collects the rows the specs wrote, and writes `<out>/perf-report.json`
 *    and `<out>/perf-summary.md`.
 * 4. In counts mode, holds the counts against
 *    `scripts/baselines/perf-budgets.json` (shrink-only; `--no-budgets` skips).
 *    Timed mode is reported only: a timing is read against the `control` shape
 *    of the same run and never against another run (`load-statistics.ts`).
 *
 * WHY THE SPECS BOOT THE SERVERS
 * ------------------------------
 * Every count is read off a real browser's wire, and the servers, the
 * PostgreSQL container, the seed, the sign-in and the binary resolver already
 * live in the E2E fixtures. Booting a second way here (`scripts/lib/server-boot`)
 * would measure a server set up differently from the one the specs drive.
 *
 * A timed run of load shapes is load-gated (`--load-max`, 10): it waits for a
 * quiet machine BEFORE it takes the lock (`--quiet-wait`, 600 s), so a busy
 * machine never holds every sweep behind a waiting measurement; inside the run
 * each window waits one minute at most, then is refused. Counts are never gated.
 *
 * `--reference-machine` confines the servers and PostgreSQL together to one
 * container of 2 CPUs / 4 GiB (DEC-1791), pins this run off those cores, and
 * names `reference-2vcpu-4gb` in every row (`host` otherwise). Linux only: it is
 * refused, before any lock or build, wherever it cannot be applied, and global
 * setup refuses again when the limits do not read back
 * (`specs/fixtures/reference-machine.ts`).
 *
 * Exit: 0 green, 1 a red verdict or a broken measurement, 2 a refused command
 * line or a refused reference machine, 3 the machine was not quiet (nothing
 * timed was measured: not a pass).
 */

import { existsSync, readFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  HOST_MACHINE,
  PERF_MACHINE_ENV,
  REFERENCE_CPUSET_ENV,
  REFERENCE_MACHINE,
  referenceCpuSplit,
  referenceMachineRefusal,
} from '../../../specs/fixtures/reference-machine'
import { PERF_LOAD_RUN_ENV } from '../../../specs/fixtures/suite-budget'
import { BINARY_PATH, STAMP_PATH } from '../../build/binary-build-stamp'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive, getExtendedEnv, git, spawn } from '../../lib/effect/command-service'
import {
  FileSystemServiceLive,
  mkdir_,
  readFile_,
  writeFile_,
} from '../../lib/effect/file-system-service'
import { budgetsPass, describeVerdict, judgeBudgets, readPerfBudgets } from '../../lib/perf-budgets'
import {
  MACHINE_NOT_QUIET_EXIT,
  PERF_USAGE,
  isLoadGatedPlan,
  isLoadOnlyPlan,
  parsePerfArgs,
  specFilesOf,
  type PerfPlan,
} from './perf-args'
import {
  UNKNOWN_COMMIT,
  buildReport,
  commitLabelOf,
  describeOverRequests,
  harnessErrors,
  loadGateRefusals,
  parseRows,
  renderSummary,
  rowProblems,
} from './perf-report'

/** A run whose rows or budgets could not be read. */
class PerfCheckError extends Data.TaggedError('PerfCheckError')<{ readonly message: string }> {}

/** The whole run's ceiling: every shape, both engines, timed mode, on a loaded machine. */
const RUN_TIMEOUT_MS = 90 * 60_000

/**
 * A run of `load-*` shapes only: one shape at 100k rows on both engines seeds
 * and reads far more. Kept just above Playwright's own wall for such a run
 * (`PERF_LOAD_GLOBAL_TIMEOUT_MS`, 180 min), so Playwright stops first and
 * writes its report.
 */
const LOAD_RUN_TIMEOUT_MS = 190 * 60_000

/** A cold binary build on a loaded machine; the service's two-minute default kills it. */
const BUILD_TIMEOUT_MS = 30 * 60_000

/** The environment the specs read their mode, engines and output file from. */
const specEnv = (
  plan: PerfPlan,
  rowsFile: string,
  requestsFile: string
): Record<string, string> => ({
  ...getExtendedEnv(),
  SOVRIUM_PERF_OUT: rowsFile,
  SOVRIUM_PERF_REQUESTS: requestsFile,
  SOVRIUM_PERF_MODE: plan.mode,
  SOVRIUM_PERF_DIALECTS: plan.dialects.join(','),
  // Blank selects source in the binary resolver (`specs/fixtures/spawn-sovrium.ts`).
  SOVRIUM_E2E_BINARY: plan.source ? '' : BINARY_PATH,
  // A load-only run gets Playwright's longer wall (`specs/fixtures/suite-budget.ts`).
  // Set to '0' otherwise, so an inherited value never stretches a default run.
  [PERF_LOAD_RUN_ENV]: isLoadOnlyPlan(plan) ? '1' : '0',
  // The load shapes' gate, people and pool (`specs/perf/_load-measure.ts`, `_load-people.ts`,
  // `_load-run.ts`). Always written, so an inherited value never changes a run unseen.
  SOVRIUM_PERF_LOAD_MAX: String(plan.loadMax),
  SOVRIUM_PERF_SAME_ACCOUNT: plan.sameAccount ? '1' : '0',
  SOVRIUM_PERF_PEOPLE_ROLES: plan.peopleRoles.join(','),
  SOVRIUM_PERF_POOL_MAX: plan.poolMax === undefined ? '' : String(plan.poolMax),
  // The machine every row names, and the two cores the confined container gets
  // (`specs/fixtures/reference-machine.ts`). Always written, like the above.
  [PERF_MACHINE_ENV]: plan.referenceMachine ? REFERENCE_MACHINE : HOST_MACHINE,
  [REFERENCE_CPUSET_ENV]: plan.referenceMachine ? referenceCpuSplit(cpus().length).confined : '',
})

/**
 * The wrapper invocation: spec files, the perf project, the tag. On the
 * reference machine the whole run (Playwright, the browsers, the load
 * generator) is pinned off the two cores the confined container owns, so it
 * never takes the CPU being measured.
 */
const wrapperArgv = (plan: PerfPlan): readonly string[] => [
  ...(plan.referenceMachine
    ? ['taskset', '--cpu-list', referenceCpuSplit(cpus().length).loadGenerator]
    : []),
  process.execPath,
  'run',
  'scripts/dev/e2e-run.ts',
  ...(plan.wait ? ['--wait'] : []),
  '--',
  ...specFilesOf(plan),
  '--project=perf',
  '--grep=@perf',
  // One worker: shapes measured side by side measure each other.
  '--workers=1',
  '--reporter=line',
]

/** How long the one git call may take before the report says `unknown`. */
const COMMIT_TIMEOUT_MS = 10_000

/**
 * The commit the run measures, read ONCE, before anything is built or measured,
 * and never a reason to fail. It labels the report and decides nothing: the
 * verdict is the rows against the baseline. Read after the specs, a
 * `git rev-parse` that timed out behind a `git gc` or a repack holding the
 * shared repository (every worktree shares one object store) would discard a
 * finished measurement. Read up front it also names the tree that was measured,
 * not whatever HEAD became during the run. `options` are the tests': a shorter
 * wait, and the environment git is found in.
 */
export const readHeadCommit = (
  options: { readonly timeoutMs?: number; readonly env?: Record<string, string> } = {}
) =>
  git(['rev-parse', '--short', 'HEAD'], {
    cwd: REPO_ROOT,
    timeout: options.timeoutMs ?? COMMIT_TIMEOUT_MS,
    throwOnError: false,
    ...(options.env === undefined ? {} : { env: options.env }),
  }).pipe(
    Effect.map((result) => commitLabelOf(result.exitCode === 0 ? result.stdout : undefined)),
    // effect-swallow: the commit is a label on the report; a git that cannot answer is written as `unknown`, said on stderr, and the measurement goes on.
    Effect.orElseSucceed(() => UNKNOWN_COMMIT),
    Effect.tap((commit) =>
      commit === UNKNOWN_COMMIT
        ? Effect.sync(() =>
            printStderr(
              'perf-check: git did not name HEAD in time; the report records the commit as `unknown`. The verdict does not depend on it.'
            )
          )
        : Effect.void
    )
  )

/** What a run is told it is (`run1`, `run2`), so two runs of one shape are read side by side. */
export const PERF_RUN_ENV = 'SOVRIUM_PERF_RUN'

/** The commit the compiled binary's build stamp names, or undefined without one. */
export const binaryStampCommit = (path: string = STAMP_PATH): string | undefined => {
  try {
    if (!existsSync(path)) return undefined
    const stamp = JSON.parse(readFileSync(path, 'utf8')) as { readonly commit?: unknown }
    return typeof stamp.commit === 'string' ? stamp.commit : undefined
  } catch {
    return undefined
  }
}

/** Two abbreviations of one commit (`abc1234` and `abc1234def`) name the same commit. */
export const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

/** One probe of the host for `--reference-machine`: its answer, or undefined when it failed. */
const probe = (argv: readonly string[]) =>
  spawn(argv, { cwd: REPO_ROOT, throwOnError: false, timeout: 30_000 }).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : undefined)),
    // effect-swallow: a probe that cannot run (no docker, no taskset) is the answer "absent", which the refusal names.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Why `--reference-machine` cannot be honoured on this host, or undefined.
 * Asked before the lock and before the build: a refusal costs nothing.
 */
const referenceRefusal = Effect.gen(function* () {
  const info = yield* probe([
    'docker',
    'info',
    '--format',
    '{{.OperatingSystem}}|{{.CgroupVersion}}',
  ])
  const [dockerOperatingSystem, dockerCgroupVersion] = info === undefined ? [] : info.split('|')
  const taskset = yield* probe(['taskset', '--version'])
  return referenceMachineRefusal({
    platform: process.platform,
    cpuCount: cpus().length,
    dockerOperatingSystem,
    dockerCgroupVersion,
    tasksetAvailable: taskset !== undefined,
  })
})

const oneMinuteLoad = (): number => Math.round((loadavg()[0] ?? 0) * 100) / 100

/** Wait, before any lock, until the one-minute load is at or under the gate; false past the wait. */
const waitForQuietMachine = (plan: PerfPlan) =>
  // effect-promise: total -- a timer loop over the load average, which cannot reject
  Effect.promise(async () => {
    const started = Date.now()
    for (;;) {
      if (oneMinuteLoad() <= plan.loadMax) return true
      if (Date.now() - started >= plan.quietWaitS * 1000) return false
      await new Promise((done) => setTimeout(done, 10_000))
    }
  })

const program = (plan: PerfPlan) =>
  Effect.gen(function* () {
    if (plan.referenceMachine) {
      const refusal = yield* referenceRefusal
      if (refusal !== undefined) {
        printStderr(
          `perf-check: --reference-machine REFUSED, nothing was measured and no lock was taken: ${refusal}`
        )
        return 2
      }
      console.log(
        `perf-check: reference machine: the servers and PostgreSQL in one container on cores ${referenceCpuSplit(cpus().length).confined} (2 CPUs, 4 GiB, no swap); this run on cores ${referenceCpuSplit(cpus().length).loadGenerator}`
      )
    }
    const commit = yield* readHeadCommit()
    const loadAtStart = oneMinuteLoad()
    const outDir = resolve(REPO_ROOT, plan.outDir)
    const rowsFile = join(outDir, 'perf-rows.jsonl')
    yield* mkdir_(outDir)
    yield* writeFile_(rowsFile, '')
    // The request list of every measured interaction, kept so a value over its
    // ceiling is named request by request in the run that produced it.
    const requestsFile = join(outDir, 'perf-requests.jsonl')
    yield* writeFile_(requestsFile, '')

    if (isLoadGatedPlan(plan)) {
      console.log(
        `perf-check: load-gated run: waiting up to ${plan.quietWaitS} s for a one-minute load at or under ${plan.loadMax} (now ${oneMinuteLoad()}), before taking the lock`
      )
      if (!(yield* waitForQuietMachine(plan))) {
        printStderr(
          `perf-check: MACHINE NOT QUIET: the load stayed at ${oneMinuteLoad()}, above ${plan.loadMax}, for ${plan.quietWaitS} s; nothing was measured and no lock was taken (exit ${MACHINE_NOT_QUIET_EXIT}, not a pass).`
        )
        return MACHINE_NOT_QUIET_EXIT
      }
    }

    if (!plan.source) {
      const built = yield* spawn([process.execPath, 'run', 'build:binary:ensure'], {
        cwd: REPO_ROOT,
        inherit: true,
        throwOnError: false,
        timeout: BUILD_TIMEOUT_MS,
      })
      if (built.exitCode !== 0) {
        printStderr('perf-check: the compiled binary could not be built; nothing was measured.')
        return 1
      }
    }

    const run = yield* spawn(wrapperArgv(plan), {
      cwd: REPO_ROOT,
      env: specEnv(plan, rowsFile, requestsFile),
      inherit: true,
      throwOnError: false,
      timeout: isLoadOnlyPlan(plan) ? LOAD_RUN_TIMEOUT_MS : RUN_TIMEOUT_MS,
    })

    const rawRows = yield* readFile_(rowsFile)
    const rows = yield* Effect.try({
      try: () => parseRows(rawRows),
      catch: (cause) => new PerfCheckError({ message: String(cause) }),
    })
    const runLabel = (process.env[PERF_RUN_ENV] ?? '').trim()
    const report = buildReport({
      plan,
      rows,
      commit,
      now: new Date(),
      runLabel: runLabel === '' ? undefined : runLabel,
      binaryCommit: plan.source ? undefined : binaryStampCommit(),
      loadAverage: { start: loadAtStart, end: oneMinuteLoad() },
      loadGate: isLoadGatedPlan(plan) ? plan.loadMax : undefined,
    })
    if (
      !plan.source &&
      report.binaryCommit !== undefined &&
      !sameCommit(report.binaryCommit, commit)
    ) {
      printStderr(
        `perf-check: the binary was built from ${report.binaryCommit}, the tree is at ${commit}; the report names both.`
      )
    }
    yield* writeFile_(join(outDir, 'perf-report.json'), `${JSON.stringify(report, null, 2)}\n`)
    yield* writeFile_(join(outDir, 'perf-summary.md'), renderSummary(report))
    console.log(`perf-check: ${rows.length} value(s) written to ${outDir}/perf-report.json`)

    const errors = harnessErrors(rows)
    if (errors.length > 0) {
      printStderr(
        `perf-check: HARNESS ERRORS (${errors.length}): the rig failed, so these values are missing, not measured (the exit code is unchanged):`
      )
      for (const error of errors) printStderr(`perf-check:   ${error}`)
    }
    const refused = loadGateRefusals(rows)
    if (refused.length > 0) {
      printStderr(
        `perf-check: MACHINE NOT QUIET: the load gate refused ${refused.length} window(s); what follows them was not measured (exit ${MACHINE_NOT_QUIET_EXIT}, not a pass):`
      )
      for (const line of refused) printStderr(`perf-check:   ${line}`)
      return MACHINE_NOT_QUIET_EXIT
    }
    const problems = rowProblems(plan, rows)
    for (const problem of problems) printStderr(`perf-check: ${problem}`)
    if (run.exitCode !== 0) {
      printStderr(`perf-check: the @perf specs exited ${run.exitCode}; the report is partial.`)
    }
    if (run.exitCode !== 0 || problems.length > 0) return 1

    if (plan.mode === 'counts' && plan.budgets) {
      const budgets = yield* Effect.try({
        try: () => readPerfBudgets(),
        catch: (cause) => new PerfCheckError({ message: String(cause) }),
      })
      const verdict = judgeBudgets(rows, budgets)
      const lines = describeVerdict(verdict)
      for (const line of lines) console.log(`perf-check: ${line}`)
      if (verdict.over.length > 0) {
        const lists = describeOverRequests(
          verdict.over.map((finding) => finding.key),
          yield* readFile_(requestsFile)
        )
        for (const line of lists) console.log(`perf-check: ${line}`)
      }
      return budgetsPass(verdict) ? 0 : 1
    }
    return 0
  }).pipe(
    Effect.catch((error) => {
      printStderr(`perf-check: ${error._tag}: ${'message' in error ? String(error.message) : ''}`)
      return Effect.succeed(1)
    }),
    Effect.provide(Layer.mergeAll(CommandServiceLive, FileSystemServiceLive))
  )

const main = async (argv: readonly string[]): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(PERF_USAGE)
    return 0
  }
  const parsed = parsePerfArgs(argv)
  if ('error' in parsed) {
    printStderr(`perf-check: ${parsed.error}\n\n${PERF_USAGE}`)
    return 2
  }
  return Effect.runPromise(program(parsed.plan))
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
