/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run perf:alternate` — the same `perf:check` on two commits, taking turns.
 *
 *   bun run perf:alternate <refA> <refB> [--runs 2] [--out <dir>] [perf:check flags…]
 *
 * WHY. One run of a load shape is not a result: the figure depends on what
 * else the machine ran. The comparison that holds is two builds run in turns
 * on one machine, below about load 10. This is that comparison:
 *
 * 1. Each ref is checked out in a throwaway worktree (`git worktree add
 *    --detach`, under the system's temporary directory) and installed
 *    (`bun install --frozen-lockfile`); `perf:check` builds its binary.
 * 2. The runs take turns: A, B, B, A for `--runs 2` (each pair reversed from the
 *    last, so neither ref always runs first on a warmer machine). Before each
 *    run the wrapper waits for the one-minute load to be at or under
 *    `--load-max` (10) when the runs are `--timed` (counts are never gated),
 *    before `perf:check` takes the lock; a run the machine never allowed is
 *    skipped and said so.
 * 3. Each run is `bun run perf:check <flags> --out <dir>/<n>-<A|B>` in the ref's
 *    worktree, labelled `SOVRIUM_PERF_RUN=<n>-<A|B>`; it takes the machine lock
 *    itself (pass `--wait`).
 * 4. `<dir>/alternate-summary.md` puts every row of every run side by side.
 * 5. The worktrees are removed, whatever happened.
 *
 * Exit: 0 every run measured, 1 a run failed or was skipped, 2 a refused command line.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive, getExtendedEnv, git, spawn } from '../../lib/effect/command-service'
import { FileSystemServiceLive, mkdir_, writeFile_ } from '../../lib/effect/file-system-service'
import { DEFAULT_LOAD_MAX } from './perf-args'

export const ALTERNATE_USAGE = [
  'Usage: bun run perf:alternate <refA> <refB> [--runs <n>] [--out <dir>] [perf:check flags…]',
  '',
  '  --runs   pairs of runs, each pair reversed from the last: 2 is A, B, B, A (default 2)',
  '  --out    where each run and the side-by-side summary go (default perf-results/alternate)',
  '  every other flag is passed to each `perf:check` run (`--shape`, `--dialects`, `--wait`,',
  `  \`--load-max\`, which the wrapper also waits for before each run, default ${DEFAULT_LOAD_MAX})`,
].join('\n')

export interface AlternatePlan {
  readonly refA: string
  readonly refB: string
  readonly runs: number
  readonly outDir: string
  readonly loadMax: number
  /** The flags each `perf:check` run gets, `--out` excepted. */
  readonly checkArgs: readonly string[]
}

/** The plan, or the reason the command line is refused. */
export const parseAlternateArgs = (
  argv: readonly string[]
): { readonly plan: AlternatePlan } | { readonly error: string } => {
  const refs: string[] = []
  const checkArgs: string[] = []
  let runs = 2
  let outDir = 'perf-results/alternate'
  let loadMax = DEFAULT_LOAD_MAX
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? ''
    const value = argv[index + 1]
    if (arg === '--runs' || arg === '--out') {
      if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value.` }
      index++
      if (arg === '--out') {
        outDir = value
        continue
      }
      const number = Number(value)
      if (!Number.isInteger(number) || number < 1) {
        return { error: `--runs takes a whole number of pairs, not "${value}".` }
      }
      runs = number
      continue
    }
    if (arg.startsWith('--')) {
      checkArgs.push(arg)
      // A flag's value goes with it (`--shape load-people`, `--load-max 8`).
      if (value !== undefined && !value.startsWith('--') && FLAGS_WITH_VALUE.has(arg)) {
        checkArgs.push(value)
        index++
        if (arg === '--load-max') {
          const number = Number(value)
          if (!Number.isFinite(number) || number <= 0) {
            return { error: `--load-max takes a load above zero, not "${value}".` }
          }
          loadMax = number
        }
      }
      continue
    }
    refs.push(arg)
  }
  const [refA, refB, ...extra] = refs
  if (refA === undefined || refB === undefined || extra.length > 0) {
    return { error: 'name exactly two refs to alternate.' }
  }
  return { plan: { refA, refB, runs, outDir, loadMax, checkArgs } }
}

/** The `perf:check` flags that take a value (the wrapper keeps the pair together). */
const FLAGS_WITH_VALUE = new Set([
  '--shape',
  '--dialects',
  '--load-max',
  '--people-roles',
  '--pool-max',
  '--quiet-wait',
])

/** The order of the runs: each pair reversed from the last (A, B, B, A, A, B…). */
export const alternateOrder = (runs: number): readonly ('A' | 'B')[] =>
  Array.from({ length: runs }, (_, pair) =>
    pair % 2 === 0 ? (['A', 'B'] as const) : (['B', 'A'] as const)
  ).flat()

/** One run's report, as `perf:check` wrote it (only what the summary reads). */
export interface RunReport {
  readonly label: string
  readonly commit?: string
  readonly loadAverage?: { readonly start: number; readonly end: number }
  readonly rows: readonly {
    readonly shape: string
    readonly scenario: string
    readonly dialect: string
    readonly metric: string
    readonly value: number | null
    readonly unit: string
  }[]
}

const cell = (row: RunReport['rows'][number] | undefined): string => {
  if (row === undefined) return '—'
  if (row.unit === 'n/a') return 'n/a'
  if (row.value === null) return 'not reached'
  return row.unit === 'ms' ? `${row.value} ms` : String(row.value)
}

/** Every row of every run side by side: one line per shape, engine, scenario and metric. */
export const renderAlternateSummary = (
  plan: AlternatePlan,
  reports: readonly RunReport[]
): string => {
  const lines = [
    `# perf:alternate: ${plan.refA} (A) against ${plan.refB} (B)`,
    '',
    `- Order: ${reports.map((r) => r.label).join(', ')}`,
    `- Load gate: ${plan.loadMax}; a single run above it is not a result`,
    ...reports.map(
      (r) =>
        `- ${r.label}: commit \`${r.commit ?? 'unknown'}\`, load ${r.loadAverage?.start ?? '?'} at start, ${r.loadAverage?.end ?? '?'} at end`
    ),
    '',
    `| Shape | Engine | Scenario | Metric | ${reports.map((r) => r.label).join(' | ')} |`,
    `|---|---|---|---|${reports.map(() => '---').join('|')}|`,
  ]
  const keyOf = (row: RunReport['rows'][number]) =>
    [row.shape, row.dialect, row.scenario, row.metric].join('\u0000')
  const keys = [...new Set(reports.flatMap((r) => r.rows.map(keyOf)))]
  for (const key of keys) {
    const [shape, dialect, scenario, metric] = key.split('\u0000')
    const cells = reports.map((r) => cell(r.rows.find((row) => keyOf(row) === key)))
    lines.push(`| ${shape} | ${dialect} | ${scenario} | ${metric} | ${cells.join(' | ')} |`)
  }
  lines.push('')
  return lines.join('\n')
}

const oneMinuteLoad = (): number => Math.round((loadavg()[0] ?? 0) * 100) / 100

/** How long the wrapper waits for the load gate before a run, at most. */
const GATE_WAIT_MS = 30 * 60_000

/** Wait until the machine's load is at or under the gate; false when it never was. */
const waitForGate = (loadMax: number) =>
  // effect-promise: total -- a timer loop over the load average, which cannot reject
  Effect.promise(async () => {
    const started = Date.now()
    for (;;) {
      if (oneMinuteLoad() <= loadMax) return true
      if (Date.now() - started > GATE_WAIT_MS) return false
      await new Promise((done) => setTimeout(done, 10_000))
    }
  })

const INSTALL_TIMEOUT_MS = 15 * 60_000
const RUN_TIMEOUT_MS = 200 * 60_000

const program = (plan: AlternatePlan) =>
  Effect.gen(function* () {
    const outDir = resolve(REPO_ROOT, plan.outDir)
    yield* mkdir_(outDir)
    const shaOf = (ref: string) =>
      git(['rev-parse', '--verify', '--short=10', `${ref}^{commit}`], {
        cwd: REPO_ROOT,
        throwOnError: false,
      })
    const a = yield* shaOf(plan.refA)
    const b = yield* shaOf(plan.refB)
    if (a.exitCode !== 0 || b.exitCode !== 0) {
      printStderr(`perf-alternate: "${a.exitCode !== 0 ? plan.refA : plan.refB}" names no commit.`)
      return 2
    }
    const shas = { A: a.stdout.trim(), B: b.stdout.trim() }
    const base = mkdtempSync(join(tmpdir(), 'sovrium-perf-alternate-'))
    const trees = { A: join(base, `A-${shas.A}`), B: join(base, `B-${shas.B}`) }
    const remove = Effect.gen(function* () {
      for (const tree of Object.values(trees)) {
        if (!existsSync(tree)) continue
        yield* git(['worktree', 'remove', '--force', tree], { cwd: REPO_ROOT, throwOnError: false })
      }
      yield* git(['worktree', 'prune'], { cwd: REPO_ROOT, throwOnError: false })
      // The directory that held them, empty once both are removed. Not forced: a
      // worktree git could not remove is still in it, and the line below names it.
      if (Object.values(trees).every((tree) => !existsSync(tree))) rmSync(base, { recursive: true })
      console.log(`perf-alternate: removed the worktrees under ${base}`)
    })
    return yield* Effect.gen(function* () {
      for (const side of ['A', 'B'] as const) {
        const added = yield* git(['worktree', 'add', '--detach', trees[side], shas[side]], {
          cwd: REPO_ROOT,
          throwOnError: false,
        })
        if (added.exitCode !== 0) {
          printStderr(`perf-alternate: could not check out ${shas[side]}: ${added.stderr.trim()}`)
          return 1
        }
        const installed = yield* spawn([process.execPath, 'install', '--frozen-lockfile'], {
          cwd: trees[side],
          inherit: true,
          throwOnError: false,
          timeout: INSTALL_TIMEOUT_MS,
        })
        if (installed.exitCode !== 0) {
          printStderr(`perf-alternate: bun install failed in ${trees[side]}.`)
          return 1
        }
      }
      const reports: RunReport[] = []
      let failed = 0
      for (const [index, side] of alternateOrder(plan.runs).entries()) {
        const label = `${index + 1}-${side}`
        // Counts do not depend on the load: only a timed run waits (before its lock, as perf:check does).
        const open = plan.checkArgs.includes('--timed') ? yield* waitForGate(plan.loadMax) : true
        if (!open) {
          printStderr(
            `perf-alternate: run ${label} skipped: the load stayed above ${plan.loadMax}.`
          )
          failed++
          continue
        }
        const runOut = join(outDir, label)
        console.log(`perf-alternate: run ${label} (${shas[side]}) at load ${oneMinuteLoad()}`)
        const run = yield* spawn(
          [process.execPath, 'run', 'perf:check', ...plan.checkArgs, '--out', runOut],
          {
            cwd: trees[side],
            env: { ...getExtendedEnv(), SOVRIUM_PERF_RUN: label },
            inherit: true,
            throwOnError: false,
            timeout: RUN_TIMEOUT_MS,
          }
        )
        if (run.exitCode !== 0) failed++
        const file = join(runOut, 'perf-report.json')
        if (existsSync(file)) {
          const report = JSON.parse(readFileSync(file, 'utf8')) as Omit<RunReport, 'label'>
          reports.push({ ...report, label })
        }
      }
      const summary = join(outDir, 'alternate-summary.md')
      yield* writeFile_(summary, renderAlternateSummary(plan, reports))
      console.log(`perf-alternate: ${reports.length} run(s) side by side in ${summary}`)
      return failed === 0 ? 0 : 1
    }).pipe(
      // effect-swallow: removing a throwaway worktree is best effort; `git worktree prune` and the printed path say what is left.
      Effect.ensuring(remove.pipe(Effect.ignore))
    )
  }).pipe(
    Effect.catch((error) => {
      printStderr(`perf-alternate: ${String(error)}`)
      return Effect.succeed(1)
    }),
    Effect.provide(Layer.mergeAll(CommandServiceLive, FileSystemServiceLive))
  )

const main = async (argv: readonly string[]): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(ALTERNATE_USAGE)
    return 0
  }
  const parsed = parseAlternateArgs(argv)
  if ('error' in parsed) {
    printStderr(`perf-alternate: ${parsed.error}\n\n${ALTERNATE_USAGE}`)
    return 2
  }
  return Effect.runPromise(program(parsed.plan))
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
