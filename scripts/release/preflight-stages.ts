/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The release pre-flight's stages, in cut order — see `preflight.ts` for the
 * runner and the reason the list exists.
 *
 * Every stage is a pure description over an injected {@link StageContext}: the
 * process spawner, the clock and the workflow file are all handed in, so each
 * stage's exact command line — and every refusal — is unit-testable without
 * running git, gh, Playwright or the quality lock.
 */

import { formatRegressionVerdict, parseRegressionLog } from './regression-log'

export interface ExecResult {
  readonly code: number
  /** stdout + stderr, interleaved as printed. */
  readonly output: string
}

export interface ExecOptions {
  readonly env?: Readonly<Record<string, string>>
  /** Do not echo to the terminal (a JSON poll). Still teed into the stage log. */
  readonly quiet?: boolean
  /**
   * Neither echo to the terminal NOR tee into the stage log (a credential).
   * `quiet` alone is not enough for a token: the stage log is a file on disk.
   */
  readonly secret?: boolean
}

export type Exec = (argv: readonly string[], options?: ExecOptions) => Promise<ExecResult>

export interface StageContext {
  readonly exec: Exec
  readonly log: (line: string) => void
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
  readonly env: Readonly<Record<string, string | undefined>>
  /** The text of `.github/workflows/ci.yml`. */
  readonly workflow: () => string
}

export interface StageOutcome {
  readonly ok: boolean
  readonly detail?: string
}

export interface Stage {
  readonly id: string
  readonly title: string
  /** The exact commands, for `--dry-run`. */
  readonly describe: (ctx: StageContext) => readonly string[]
  readonly run: (ctx: StageContext) => Promise<StageOutcome>
}

const show = (argv: readonly string[]): string => argv.join(' ')

/** Run each command in turn, stopping at the first non-zero exit. */
const runEach = async (
  ctx: StageContext,
  commands: readonly (readonly string[])[],
  options?: ExecOptions
): Promise<StageOutcome> => {
  for (const argv of commands) {
    const { code } = await ctx.exec(argv, options)
    if (code !== 0) return { ok: false, detail: `\`${show(argv)}\` exited ${code}` }
  }
  return { ok: true }
}

const commandStage = (id: string, title: string, argv: readonly string[]): Stage => ({
  id,
  title,
  describe: () => [show(argv)],
  run: (ctx) => runEach(ctx, [argv]),
})

// ── CI steps reused verbatim ────────────────────────────────────────────────

export interface WorkflowStep {
  readonly run: string
  readonly env: Readonly<Record<string, string>>
}

/**
 * A step of the CI workflow, read out of the YAML so the pre-flight runs the
 * SAME shell CI runs and can never drift from it. A missing step, or an `env`
 * value that is a `${{ }}` expression the runner would have to resolve, throws:
 * reconstructing it here would be the second copy this reader exists to avoid.
 */
export const workflowStep = (yaml: string, name: string): WorkflowStep => {
  const parsed = Bun.YAML.parse(yaml) as {
    readonly jobs?: Record<string, { readonly steps?: readonly Record<string, unknown>[] }>
  }
  const step = Object.values(parsed.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .find((candidate) => candidate['name'] === name)
  if (step === undefined || typeof step['run'] !== 'string') {
    throw new Error(`ci.yml has no step named "${name}" with a \`run:\` — the pre-flight reads it`)
  }
  const env = Object.entries((step['env'] ?? {}) as Record<string, unknown>).map(
    ([key, value]) => [key, String(value)] as const
  )
  const expression = env.find(([, value]) => value.includes('${{'))
  if (expression !== undefined) {
    throw new Error(`ci.yml step "${name}" sets ${expression[0]} from a runner expression`)
  }
  return { run: step['run'], env: Object.fromEntries(env) }
}

const workflowStage = (id: string, title: string, steps: readonly string[]): Stage => ({
  id,
  title,
  describe: (ctx) =>
    steps.flatMap((name) => {
      const step = workflowStep(ctx.workflow(), name)
      const env = Object.entries(step.env).map(([key, value]) => `${key}=${value} `)
      return [`# ci.yml "${name}"`, `${env.join('')}bash -eo pipefail -c '…'`, step.run.trim()]
    }),
  run: async (ctx) => {
    for (const name of steps) {
      const step = workflowStep(ctx.workflow(), name)
      const outcome = await runEach(ctx, [['bash', '-eo', 'pipefail', '-c', step.run]], {
        env: step.env,
      })
      if (!outcome.ok) return { ok: false, detail: `ci.yml "${name}" failed` }
    }
    return { ok: true }
  },
})

// ── b. the tree the push will land on ───────────────────────────────────────

export const treeStage: Stage = {
  id: 'tree',
  title: 'origin/main is contained in HEAD',
  describe: () => [
    'git fetch origin',
    'git rev-list --count HEAD..origin/main   # must be 0',
    'git status --porcelain                   # warns when dirty',
  ],
  run: async (ctx) => {
    const fetched = await ctx.exec(['git', 'fetch', 'origin'])
    if (fetched.code !== 0) return { ok: false, detail: '`git fetch origin` failed' }
    const ahead = await ctx.exec(['git', 'rev-list', '--count', 'HEAD..origin/main'], {
      quiet: true,
    })
    const missing = Number(ahead.output.trim())
    if (ahead.code !== 0 || Number.isNaN(missing)) {
      return { ok: false, detail: 'could not compare HEAD with origin/main' }
    }
    if (missing > 0) {
      return {
        ok: false,
        detail:
          `origin/main has ${missing} commit(s) not on HEAD: your push would carry a tree ` +
          'no run has tested; merge origin/main first',
      }
    }
    const status = await ctx.exec(['git', 'status', '--porcelain'], { quiet: true })
    if (status.output.trim() !== '') {
      ctx.log(
        '[preflight] warning: the worktree is dirty — the gates below test files the push will not carry'
      )
    }
    return { ok: true }
  },
}

// ── j. CodeQL on the current main ──────────────────────────────────

export const REPOSITORY_URL = 'https://github.com/sovrium/sovrium.git'
export const ANALYSES_PATH =
  'repos/sovrium/sovrium/code-scanning/analyses?ref=refs/heads/main&per_page=5'
export const CODEQL_TIMEOUT_MS = 20 * 60_000
export const CODEQL_POLL_MS = 30_000

/** Is there a CodeQL analysis of `sha` in an analyses API response? */
export const hasAnalysisFor = (body: string, sha: string): boolean => {
  const parsed: unknown = JSON.parse(body)
  return (
    Array.isArray(parsed) &&
    parsed.some(
      (entry: { readonly commit_sha?: unknown; readonly tool?: { readonly name?: unknown } }) =>
        entry.commit_sha === sha && (entry.tool?.name ?? 'CodeQL') === 'CodeQL'
    )
  )
}

/** The only verdict line that is a PASS — `skipped` (GitHub unreachable) is not. */
export const CLEAN_VERDICT = /Code-scanning verdict: alerts: \d+ \(none blocking\)/

export const codeqlStage: Stage = {
  id: 'codeql',
  title: 'CodeQL has analysed main on GitHub, and no alert blocks',
  describe: () => [
    `git ls-remote ${REPOSITORY_URL} main`,
    `gh api '${ANALYSES_PATH}'   # every ${CODEQL_POLL_MS / 1000}s, up to ${CODEQL_TIMEOUT_MS / 60_000} min, until that sha is analysed`,
    'CODE_SCANNING_TOKEN=${CODE_SCANNING_TOKEN:-$(gh auth token)} bun run scripts/quality/check-code-scanning-alerts.ts',
  ],
  run: async (ctx) => {
    const remote = await ctx.exec(['git', 'ls-remote', REPOSITORY_URL, 'main'], { quiet: true })
    const sha = remote.output.trim().split(/\s+/)[0] ?? ''
    if (remote.code !== 0 || !/^[0-9a-f]{40}$/.test(sha)) {
      return { ok: false, detail: 'could not resolve main on GitHub' }
    }
    const started = ctx.now()
    for (;;) {
      const polled = await ctx.exec(['gh', 'api', ANALYSES_PATH], { quiet: true })
      if (polled.code !== 0) {
        return {
          ok: false,
          detail: `the code-scanning API refused: ${polled.output.trim().slice(0, 200)}`,
        }
      }
      if (hasAnalysisFor(polled.output, sha)) break
      const waited = ctx.now() - started
      if (waited >= CODEQL_TIMEOUT_MS) {
        return {
          ok: false,
          detail: `no CodeQL analysis of ${sha.slice(0, 10)} after ${CODEQL_TIMEOUT_MS / 60_000} min`,
        }
      }
      ctx.log(
        `[preflight] codeql: waiting for the analysis of ${sha.slice(0, 10)} (${Math.round(waited / 1000)}s)`
      )
      await ctx.sleep(CODEQL_POLL_MS)
    }
    const token =
      ctx.env['CODE_SCANNING_TOKEN'] ??
      (await ctx.exec(['gh', 'auth', 'token'], { secret: true })).output.trim()
    const gate = await ctx.exec(['bun', 'run', 'scripts/quality/check-code-scanning-alerts.ts'], {
      env: { CODE_SCANNING_TOKEN: token },
    })
    return gate.code === 0 && CLEAN_VERDICT.test(gate.output)
      ? { ok: true }
      : {
          ok: false,
          detail: 'the code-scanning gate did not return a clean verdict (a skip is not a pass)',
        }
  },
}

// ── k. the full regression suite, on the compiled binary ────────────────────

export const REGRESSION_ENV = {
  SOVRIUM_FULL_REGRESSION: '1',
  SOVRIUM_E2E_BINARY: './sovrium',
} as const
export const REGRESSION_COMMAND = ['bun', 'test:e2e:regression', '--wait'] as const

export const regressionStage: Stage = {
  id: 'regression',
  title: 'full @regression suite on ./sovrium',
  describe: () => [
    'bun run build:binary',
    `SOVRIUM_FULL_REGRESSION=1 SOVRIUM_E2E_BINARY=./sovrium ${show(REGRESSION_COMMAND)}   # log parsed by scripts/release/regression-log.ts`,
  ],
  run: async (ctx) => {
    const built = await runEach(ctx, [['bun', 'run', 'build:binary']])
    if (!built.ok) return built
    const run = await ctx.exec(REGRESSION_COMMAND, { env: REGRESSION_ENV })
    const verdict = parseRegressionLog(run.output)
    formatRegressionVerdict(verdict).forEach((line) => ctx.log(`[preflight] ${line}`))
    if (run.code !== 0 && verdict.ok) {
      return { ok: false, detail: `the run exited ${run.code} with a clean summary — read its log` }
    }
    return verdict.ok
      ? { ok: true }
      : { ok: false, detail: verdict.failures.map((f) => f.kind).join(', ') }
  },
}

// ── j2. the cost criteria, whole files ──────────────────────────────────────

/**
 * The cost-counting spec files run WHOLE, `@spec` included, which the
 * `regression` stage never selects (`docs/architecture/e2e-scope.md`, "Cost
 * criteria run whole"). Each criterion picks its engine itself, so this one run
 * covers SQLite and PostgreSQL wherever a file states both. The set is below the
 * 60-file sweep cap, so it takes no machine lock.
 */
export const COST_CRITERIA_COMMAND =
  'bun test:e2e -- $(bun run scripts/drift/check-cost-criteria.ts --files)'

export const costCriteriaStage: Stage = {
  id: 'cost-criteria',
  title: 'cost-counting spec files, whole (@spec included)',
  describe: () => [COST_CRITERIA_COMMAND],
  run: (ctx) => runEach(ctx, [['bash', '-eo', 'pipefail', '-c', COST_CRITERIA_COMMAND]]),
}

// ── j3. the performance counts, both engines ────────────────────────────────

/**
 * The counts of `bun run perf:check` on SQLite AND PostgreSQL, held to
 * `scripts/baselines/perf-budgets.json` (a
 * tier-1 gate). CI's `perf` job runs SQLite only, so a
 * PostgreSQL count that moved is seen here, once per cut, before the tag. The
 * default shapes, then the opt-in held shape `automation-fanout`; each run
 * builds the binary if stale and queues on the machine lock (`--wait`).
 */
export const PERF_COUNTS_COMMANDS: readonly (readonly string[])[] = [
  ['bun', 'run', 'perf:check', '--counts', '--dialects', 'sqlite,postgres', '--wait'],
  [
    'bun',
    'run',
    'perf:check',
    '--counts',
    '--shape',
    'automation-fanout',
    '--dialects',
    'sqlite,postgres',
    '--wait',
    '--out',
    'perf-results/automation-fanout',
  ],
]

export const perfCountsStage: Stage = {
  id: 'perf-counts',
  title: 'performance counts on SQLite and PostgreSQL, held to the budgets',
  describe: () => PERF_COUNTS_COMMANDS.map(show),
  run: (ctx) => runEach(ctx, PERF_COUNTS_COMMANDS),
}

// ── the cut order ───────────────────────────────────────────────────────────

/**
 * Cut order: cheapest and most-often-red first, so a FAIL costs seconds, and
 * the two that hold the machine (quality, the regression suite) last of their
 * kind. There is deliberately no `bun run build`: nothing is published to npm and
 * Declaration Emit runs inside `quality`.
 */
export const STAGES: readonly Stage[] = [
  commandStage('analyze-commits', 'version, changelog, scope and prose checks', [
    'bun',
    'run',
    'scripts/release/analyze-commits.ts',
    '--dry-run',
  ]),
  treeStage,
  commandStage('workflow-lint', 'workflow lint', [
    'bun',
    'run',
    'scripts/quality/check-workflow-lint.ts',
  ]),
  // macOS skips every gated snapshot spec, so a missing Linux baseline is
  // invisible to the regression stage; presence is checkable without a browser.
  commandStage('snapshot-baselines', 'every gated snapshot baseline is committed', [
    'bun',
    'run',
    'scripts/drift/check-snapshot-baselines-present.ts',
  ]),
  commandStage('progress', 'specs + user stories (strict)', ['bun', 'run', 'progress', '--strict']),
  commandStage('quality', 'quality without Smart E2E (queues on the machine lock)', [
    'bun',
    'run',
    'quality',
    '--skip-e2e',
    '--wait',
  ]),
  workflowStage('configs', 'shipped configs validate', [
    'Validate the template and console configs',
  ]),
  workflowStage('migrations', 'migration drift guard', ['Migration drift (postgres and sqlite)']),
  codeqlStage,
  costCriteriaStage,
  perfCountsStage,
  regressionStage,
]
