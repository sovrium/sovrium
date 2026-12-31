/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cheap gates a lane runs, as data, and the verdicts read off their output.
 *
 * Shared by `scripts/dev/gates-lane.ts` (a lane's whole cheap-gate pass,
 * `bun run gates:lane`), `scripts/dev/integrate-lanes.ts` (the router's
 * per-merge gates) and `scripts/dev/e2e-run.ts` (`--suggest`). The contract they
 * implement is `.claude/rules/parallel-gates.md`: a lane runs cheap targeted
 * checks and never a heavy gate, so NOTHING built here runs `bun run quality`,
 * a domain sweep or anything else that takes the machine-wide lock. The lane pass itself is
 * counted instead (`lane-slots.ts`).
 * `heavyGateArgv` names those shapes and the unit test holds every plan to it.
 *
 * Every step's whole output is written to a log file; a red step prints the
 * path, never a truncated excerpt that hides the line that mattered.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { classifyChangeSet, domainCommandDirsOf } from './e2e-selection'
import { getExtendedEnv, git, spawn } from './effect/command-service'
import type { ClassifiedFile } from './e2e-selection'

// ─── Plan ────────────────────────────────────────────────────────────────────

/** One gate: the argv it runs, or the reason it does not run. */
export interface GateStep {
  readonly id: string
  readonly title: string
  readonly argv: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly timeoutMs: number
  /** Set when the step is planned out; the step is printed, never run. */
  readonly skipReason?: string
}

/** What decides the plan, all of it read off the change before anything runs. */
export interface PlanInput {
  /** Files the formatter covers (`bun fmt --list-files` over the touched files). */
  readonly formattable: readonly string[]
  /** Touched files the Lint gate lints. */
  readonly lintable: readonly string[]
  /** Whether the change touches an Effect pipeline, a Schema decode or a test of either. */
  readonly effect: boolean
  /** Whether the change moves an exported declaration of the declaration-emit project. */
  readonly declarations: boolean
  /** `lane` runs the unit suite and the conditional typechecks; `merge` is the router's per-merge set. */
  readonly profile: 'lane' | 'merge'
  /** Plan the unit suite out (`--no-unit`). */
  readonly skipUnit?: boolean
  /** `merge` only: the drift checks' unit tests the merge reaches ({@link driftUnitTestsFor}). */
  readonly driftUnitTests?: readonly string[]
}

const MINUTE = 60_000

/** Heap the TypeScript 6 compiler needs (`tscChildEnv()`). */
export const BIG_HEAP_ENV: Readonly<Record<string, string>> = {
  NODE_OPTIONS: '--max-old-space-size=12288',
}

/**
 * The Lint gate over named files, exactly as the quality gate runs it:
 * `scripts/quality/check-lint.ts` (ADR-159), `bun lint` plus the narrow typed
 * ESLint pass, which ignores a named file neither pass lints.
 */
export const lintArgv = (files: readonly string[]): readonly string[] => [
  'bun',
  'run',
  'scripts/quality/check-lint.ts',
  ...files,
]

/**
 * The plan, in run order. A step that cannot apply is kept with its reason, so
 * the printed plan says what was left out as well as what runs.
 *
 * The Lint step is planned OUT on an empty file list, never run: the driver
 * with no path lints the whole repository.
 */
export const buildGatePlan = (input: PlanInput): readonly GateStep[] => {
  const lane = input.profile === 'lane'
  const steps: readonly GateStep[] = [
    {
      id: 'format',
      title: 'Format',
      argv: ['bun', 'fmt', '--check', ...input.formattable],
      timeoutMs: 10 * MINUTE,
      ...(input.formattable.length === 0
        ? { skipReason: 'no touched file the formatter covers' }
        : {}),
    },
    {
      id: 'lint',
      title: 'Lint',
      argv: lintArgv(input.lintable),
      timeoutMs: 45 * MINUTE,
      ...(input.lintable.length === 0 ? { skipReason: 'no touched file the linter lints' } : {}),
    },
    {
      id: 'typecheck',
      title: 'TypeScript',
      argv: ['bun', 'run', 'typecheck'],
      timeoutMs: 15 * MINUTE,
    },
    {
      id: 'effect',
      title: 'Effect Diagnostics',
      argv: ['bun', 'run', 'typecheck:effect'],
      timeoutMs: 20 * MINUTE,
      ...(!lane
        ? { skipReason: 'not a per-merge gate (the router runs it once, inside quality)' }
        : input.effect
          ? {}
          : { skipReason: 'no touched file imports effect or decodes a Schema' }),
    },
    {
      id: 'declarations',
      title: 'Declaration Emit',
      argv: ['bun', 'run', 'typecheck:declarations'],
      env: BIG_HEAP_ENV,
      timeoutMs: 30 * MINUTE,
      ...(!lane
        ? { skipReason: 'not a per-merge gate (the router runs it once, inside quality)' }
        : input.declarations
          ? {}
          : { skipReason: 'no exported declaration under src/ moved' }),
    },
    {
      id: 'drift',
      title: 'Drift checks (whole check-drift.ts)',
      argv: ['bun', 'run', 'scripts/quality/check-drift.ts'],
      timeoutMs: 40 * MINUTE,
    },
    {
      id: 'drift-units',
      title: "Drift checks' unit tests (those whose check imports a merged file)",
      argv: ['bun', 'test', '--parallel', ...(input.driftUnitTests ?? [])],
      timeoutMs: 15 * MINUTE,
      ...(lane
        ? { skipReason: 'the lane runs the whole unit suite' }
        : (input.driftUnitTests ?? []).length === 0
          ? { skipReason: "no drift check's import closure holds a merged file" }
          : {}),
    },
    {
      // Whole tree, uncached (~15 s): an unused export is a cross-file finding no touched-file
      // check sees. Uncached because the quality step's cache is salted by knip.config.ts and a
      // lane may edit it.
      id: 'knip',
      title: 'Knip (unused files, exports, dependencies)',
      argv: ['bunx', 'knip'],
      timeoutMs: 10 * MINUTE,
    },
    {
      id: 'commits',
      title: 'Commit analysis (--dry-run)',
      argv: ['bun', 'run', 'scripts/release/analyze-commits.ts', '--dry-run'],
      timeoutMs: 5 * MINUTE,
    },
    {
      id: 'unit',
      title: 'Unit tests (whole suite)',
      argv: ['bun', 'run', 'test:unit'],
      timeoutMs: 40 * MINUTE,
      ...(!lane
        ? { skipReason: 'not a per-merge gate (the router runs it once, inside quality)' }
        : input.skipUnit === true
          ? { skipReason: '--no-unit' }
          : {}),
    },
  ]
  return steps
}

/**
 * Whether an argv is a heavy gate: the quality pipeline, a domain sweep, the
 * full suite or the perf check. A lane runs none of them; the router's tool
 * runs none of them either (it runs the cheap set per merge and leaves the
 * heavy ones to the router, once).
 */
export const heavyGateArgv = (argv: readonly string[]): boolean =>
  argv.some(
    (arg) =>
      arg === 'quality' ||
      arg === 'check:all' ||
      arg === 'test:all' ||
      /check-quality|test:e2e|e2e-run|perf:check/.test(arg)
  )

// ─── Classifiers over the change ─────────────────────────────────────────────

/** A merged file that moves every check at once: the dependency set or the compiler's config. */
const MOVES_EVERY_CHECK = /^(?:package\.json|bun\.lock|bunfig\.toml|tsconfig[^/]*\.json)$/

/**
 * The `scripts/drift/*.test.ts` files a merge reaches: each one whose import closure (relative and
 * `@/` imports, followed through `src/` too) holds a merged file, the test itself included; every
 * one when a merged file moves every check ({@link MOVES_EVERY_CHECK}).
 *
 * Building the closures takes under a second and a merge usually selects a handful of files, where
 * the whole set takes about half a minute even under `--parallel`. A check that reads a file by
 * path rather than importing it is not selected by its reader: the whole drift run in the same plan
 * (`drift`), and the router's quality run, still read it.
 */
export const driftUnitTestsFor = (root: string, changed: readonly string[]): readonly string[] => {
  const dir = join(root, 'scripts', 'drift')
  if (!existsSync(dir)) return []
  const tests = readdirSync(dir)
    .filter((name) => name.endsWith('.test.ts'))
    .toSorted()
    .map((name) => join(dir, name))
  const rel = (file: string): string => relative(root, file)
  if (changed.some((file) => MOVES_EVERY_CHECK.test(file))) return tests.map(rel)
  const merged = new Set(changed)
  const transpiler = new Bun.Transpiler({ loader: 'tsx' })
  const edges = new Map<string, readonly string[]>()
  const importsOf = (file: string): readonly string[] => {
    const known = edges.get(file)
    if (known !== undefined) return known
    const read = (() => {
      try {
        return transpiler.scanImports(readFileSync(file, 'utf8'))
      } catch {
        return []
      }
    })()
    const found = read.flatMap(({ path }) => {
      const base = path.startsWith('@/')
        ? join(root, 'src', path.slice(2))
        : path.startsWith('.')
          ? resolve(dirname(file), path)
          : undefined
      if (base === undefined) return []
      const hit = ['.ts', '.tsx', '/index.ts', '/index.tsx', '']
        .map((suffix) => `${base}${suffix}`)
        .find((candidate) => /\.tsx?$/.test(candidate) && existsSync(candidate))
      return hit === undefined ? [] : [hit]
    })
    edges.set(file, found)
    return found
  }
  const reaches = (test: string): boolean => {
    const seen = new Set<string>()
    const stack = [test]
    for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
      if (seen.has(file)) continue
      seen.add(file)
      if (merged.has(rel(file))) return true
      stack.push(...importsOf(file))
    }
    return false
  }
  return tests.filter(reaches).map(rel)
}

const LINTABLE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/

/** Touched files the Lint gate lints (each linter's own ignores still apply). */
export const lintableFiles = (files: readonly string[]): readonly string[] =>
  files.filter((file) => LINTABLE.test(file))

/**
 * An Effect pipeline or a Schema decode, read off the source text: an import of
 * `effect` or one of its subpaths, or a `Schema.decode*` call. A test of either
 * imports one of them, so it is caught by the same reading.
 */
const EFFECT_SOURCE = /from\s+['"]effect(?:\/[^'"]*)?['"]|\bSchema\.decode/

/** Whether any touched TypeScript file is an Effect pipeline, a Schema decode or a test of one. */
export const touchesEffect = (
  files: readonly string[],
  read: (file: string) => string | undefined
): boolean =>
  files.filter((file) => /\.tsx?$/.test(file)).some((file) => EFFECT_SOURCE.test(read(file) ?? ''))

/** Non-test TypeScript under `src/`: what `tsconfig.declaration-check.json` reads. */
export const isDeclarationSource = (file: string): boolean =>
  file.startsWith('src/') && /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)

/**
 * Whether a unified diff adds or removes an `export` line. A declaration-emit
 * error (TS7056, TS4023, TS4058) is about an EXPORTED declaration, so an edit
 * that moves none of them is planned out. Blind spot: an export whose inferred
 * type grows because a body it calls changed; the router's quality run is the
 * backstop for that one.
 */
export const diffMovesExports = (diff: string): boolean => /^[+-](?![+-])\s*export\b/m.test(diff)

// ─── Verdicts ────────────────────────────────────────────────────────────────

/**
 * `confirm`: the step passed, and what it found is a decision rather than a
 * defect. Only the commit analysis gives it, to a lane commit that bumps the
 * version: a `feat:` or `fix:` may be right, but only the router (with the
 * maintainer's rule on bumping types) can say so. It does not fail the run, and
 * the summary lists it apart from the reds.
 */
export type StepVerdict = 'green' | 'red' | 'unknown' | 'skipped' | 'confirm'

/**
 * What a process ended by SIGKILL exits with. Nothing here sends one to a step,
 * so it is the kernel reclaiming memory, on a small machine or a full one.
 */
export const KILLED_EXIT_CODE = 137

/**
 * The checks `check-drift.ts` cut off at their deadline. Under load the gate
 * reports them as UNKNOWN; whatever the exit code says, a cut-off check
 * verified nothing, so the gate is not green until each is re-run alone.
 */
export const unknownDriftChecks = (output: string): readonly string[] => [
  ...new Set(
    [...output.matchAll(/^(\S.*?) did not finish within .+? and was cut off\./gm)].map((match) =>
      (match[1] ?? '').trim()
    )
  ),
]

/**
 * The checks `check-drift.ts` found red, less those it cut off: each report opens with the
 * check's name on one line and its `Contract:` on the next (`printReport` there).
 */
export const redDriftChecks = (output: string): readonly string[] => {
  const unknown = unknownDriftChecks(output)
  return [
    ...new Set(
      [...output.matchAll(/^(\S.*)\nContract: /gm)].map((match) => (match[1] ?? '').trim())
    ),
  ].filter((name) => !unknown.includes(name))
}

/**
 * The drift step's verdict. A red check is a finding whatever the load did to its
 * neighbours, so it outranks an UNKNOWN; an UNKNOWN outranks the exit code.
 */
export const driftVerdict = (exitCode: number, output: string): StepVerdict =>
  redDriftChecks(output).length > 0
    ? 'red'
    : unknownDriftChecks(output).length > 0
      ? 'unknown'
      : exitCode === 0
        ? 'green'
        : 'red'

/**
 * The test files `bun test` reported a `(fail)` under. Bun prints a
 * `<path>.test.ts:` header before the results of each file it reports on.
 */
export const failingTestFiles = (output: string): readonly string[] => {
  const failing = new Set<string>()
  let current: string | undefined
  for (const line of output.split('\n')) {
    const header = /^(\S+\.test\.tsx?):\s*$/.exec(line)
    if (header) current = header[1]
    else if (line.startsWith('(fail)') && current !== undefined) failing.add(current)
  }
  return [...failing].sort()
}

/** A commit type that moves the version (`feat`, `fix`, `perf`, a `!`, or a release trigger). */
export const isBumpingSubject = (subject: string): boolean =>
  /^(?:feat|fix|perf)(?:\([^)]*\))?!?:/.test(subject) ||
  /^[a-z]+(?:\([^)]*\))?!:/.test(subject) ||
  subject.startsWith('release:')

// ─── Suggested touched domains ───────────────────────────────────────────────

export interface DomainSuggestion {
  /** `test:e2e:domain` directories, in `e2e-scope.md` form. */
  readonly domains: readonly string[]
  /** Files that reach past any one spec tier (core, unmapped runtime source, harness). */
  readonly fullSuite: readonly ClassifiedFile[]
  /** The report line, `TOUCHED DOMAINS: …` or `TOUCHED DOMAINS: none`. */
  readonly line: string
}

/**
 * The `specs/` directories a change maps to, through the same rule table Smart
 * E2E selects with. A spec the change edits counts as its own domain.
 */
export const suggestTouchedDomains = (
  changed: readonly string[],
  corpus: readonly string[]
): DomainSuggestion => {
  const { mappedSpecs, fullSuiteFiles } = classifyChangeSet(changed, corpus)
  const editedSpecs = changed.filter(
    (file) => file.startsWith('specs/') && file.endsWith('.spec.ts')
  )
  const domains = domainCommandDirsOf([...new Set([...mappedSpecs, ...editedSpecs])])
  return {
    domains,
    fullSuite: fullSuiteFiles,
    line: `TOUCHED DOMAINS: ${domains.length === 0 ? 'none' : domains.join(', ')}`,
  }
}

// ─── The change, read from git ───────────────────────────────────────────────

const lines = (text: string): readonly string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')

/**
 * The local branches a lane may have been cut from: `main`, and every
 * `chore/integrate-*` branch not yet merged into it. A merged one is no nearer
 * than `main` itself (main holds its commits), so it is never read: each one
 * would cost a git walk.
 */
export const INTEGRATION_BRANCH_PATTERN = 'chore/integrate-*'

/** The candidate whose merge base is nearest HEAD (fewest commits of HEAD past it). */
export const pickBase = (
  candidates: readonly { readonly branch: string; readonly ahead: number }[]
): string | undefined =>
  [...candidates].sort((a, b) => a.ahead - b.ahead || a.branch.localeCompare(b.branch))[0]?.branch

const gitOut = (args: readonly string[], cwd: string) =>
  git(args, { cwd, throwOnError: false, timeout: 2 * MINUTE }).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout : '')),
    // effect-swallow: a git question with no answer reads as empty, and every caller fails closed on empty (no base resolves, so the command exits 2 naming --base)
    Effect.orElseSucceed(() => '')
  )

/**
 * Why a run must not start, or `undefined` when it is confined to one work tree. Pure.
 *
 * Every path `gates:lane` uses (the tree it measures, the cwd of each step,
 * `tmp/gates-lane/`) derives from the copy of the script that runs, never from
 * the caller's cwd. So the only way a run measures a PEER's worktree, and
 * leaves its logs there, is to be started from inside that worktree or by an
 * absolute path to its script. The first is visible only in the worktree named
 * on the run's first and last lines; the second is refused here: the caller's
 * work tree (`git rev-parse --show-toplevel` from its cwd) must be the script's.
 * An unanswered git question (`''`) is a refusal too, never a pass.
 */
export const confinementError = (scriptRoot: string, callerTopLevel: string): string | undefined =>
  callerTopLevel === scriptRoot
    ? undefined
    : callerTopLevel === ''
      ? `the caller's cwd is in no git work tree; run it from inside ${scriptRoot}`
      : `this is ${scriptRoot}'s copy of gates:lane, run from ${callerTopLevel}: ` +
        `it would measure ${scriptRoot} and write its logs there. ` +
        `Run \`bun run gates:lane\` from inside the work tree you mean to measure`

/** The work tree `cwd` sits in (`''` when git cannot say) and its branch. */
export const readWorkTree = (cwd: string) =>
  Effect.gen(function* () {
    const topLevel = (yield* gitOut(['rev-parse', '--show-toplevel'], cwd)).trim()
    const branch = (yield* gitOut(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim()
    return { topLevel, branch }
  })

/** The base branch: `--base` when given, else the nearest candidate. */
export const resolveBase = (cwd: string, override: string | undefined) =>
  Effect.gen(function* () {
    if (override !== undefined) return override
    const current = (yield* gitOut(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim()
    const open = lines(
      yield* gitOut(
        [
          'branch',
          '--list',
          INTEGRATION_BRANCH_PATTERN,
          '--no-merged',
          'main',
          '--format=%(refname:short)',
        ],
        cwd
      )
    )
    const branches = ['main', ...open].filter((branch) => branch !== current)
    const candidates = yield* Effect.forEach(branches, (branch) =>
      gitOut(['rev-list', '--count', 'HEAD', `^${branch}`], cwd).pipe(
        Effect.map((out) => ({
          branch,
          ahead: out.trim() === '' ? Number.NaN : Number(out.trim()),
        }))
      )
    )
    return pickBase(candidates.filter((c) => Number.isFinite(c.ahead)))
  })

export interface LaneChange {
  readonly base: string
  readonly mergeBase: string
  /**
   * The branch's own change: every existing file that differs from the merge
   * base (its commits, then staged and unstaged edits) plus untracked files.
   * Never a commit the base gained after the branch was cut: the base is read
   * only through the merge base.
   */
  readonly files: readonly string[]
  /** Of {@link files}' sources: files the branch's commits touched (`<merge base>..HEAD`). */
  readonly committed: readonly string[]
  /** Of {@link files}' sources: tracked files edited, staged or not, since HEAD. */
  readonly uncommitted: readonly string[]
  /** Of {@link files}' sources: untracked, not ignored. */
  readonly untracked: readonly string[]
  /** Subjects of the commits past the merge base, newest first. */
  readonly subjects: readonly string[]
  /** The same commits without the merges, each with the files it changed. */
  readonly commits: readonly LaneCommit[]
}

export interface LaneCommit {
  readonly subject: string
  readonly files: readonly string[]
}

/** `git log --format=%x00%s --name-only`: a NUL opens each commit, its files follow. Pure. */
export const parseLaneCommits = (output: string): readonly LaneCommit[] =>
  output
    .split('\0')
    .slice(1)
    .map((entry) => {
      const [subject = '', ...files] = lines(entry)
      return { subject, files }
    })

/** Why no change was measured; the command exits 2 with this reason. */
export interface LaneChangeRefusal {
  readonly refusal: string
}

export const isLaneChangeRefusal = (
  result: LaneChange | LaneChangeRefusal
): result is LaneChangeRefusal => 'refusal' in result

/**
 * Whether the checkout being measured IS the base branch: then nothing is a
 * branch's own change, and the "change" would be whatever a peer left
 * uncommitted in it.
 */
export const measuresTheBaseItself = (currentBranch: string, base: string): boolean =>
  currentBranch === base || currentBranch === base.replace(/^refs\/heads\//, '')

const refused = (refusal: string): LaneChangeRefusal => ({ refusal })

/**
 * A git question that must be answered: a failure is a refusal, never an empty
 * answer. Shared with `scripts/dev/integrate-lanes.ts`, for its per-merge file
 * list.
 */
export class LaneGitError extends Data.TaggedError('LaneGitError')<{ readonly message: string }> {}

/**
 * Run git and accept only the exit codes listed in `answers`; any other exit,
 * or git failing to start, is a {@link LaneGitError} naming the command and its
 * stderr. `core.quotePath=false`: a non-ASCII path comes back as UTF-8, not a
 * quoted octal escape.
 */
export const gitExit = (
  args: readonly string[],
  cwd: string,
  answers: readonly number[],
  timeout = 2 * MINUTE
) =>
  git(['-c', 'core.quotePath=false', ...args], { cwd, throwOnError: false, timeout }).pipe(
    Effect.mapError(
      (error) => new LaneGitError({ message: `git ${args.join(' ')}: ${String(error)}` })
    ),
    Effect.filterOrFail(
      (result) => answers.includes(result.exitCode),
      (result) =>
        new LaneGitError({
          message: `git ${args.join(' ')} exited ${result.exitCode}: ${result.stderr.trim()}`,
        })
    )
  )

/** Git's stdout when it exits 0; any other exit is a {@link LaneGitError}. */
export const gitStrict = (args: readonly string[], cwd: string, timeout = 2 * MINUTE) =>
  gitExit(args, cwd, [0], timeout).pipe(Effect.map((result) => result.stdout))

/**
 * A question whose "no" is exit 1, such as `rev-parse --verify --quiet <ref>`
 * on a ref that does not exist: exit 0 is the trimmed answer, exit 1 is
 * `undefined` (absent), and anything else (not a repository, git missing, a
 * corrupt object store, all exit 128 or fail to start) is a {@link LaneGitError}.
 */
export const gitProbe = (args: readonly string[], cwd: string) =>
  gitExit(args, cwd, [0, 1]).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : undefined))
  )

/**
 * The change a lane is about to hand back, measured from the merge base with
 * its base branch. Every git question here fails CLOSED: a failed diff read as
 * an empty one would shrink the file list and plan Lint and the Effect gate
 * out without a word.
 */
export const readLaneChange = (cwd: string, override: string | undefined) =>
  Effect.gen(function* () {
    const base = yield* resolveBase(cwd, override)
    if (base === undefined)
      return refused('no base branch found (main or chore/integrate-*); pass --base <branch>.')
    const current = (yield* gitStrict(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim()
    if (measuresTheBaseItself(current, base))
      return refused(
        `HEAD is ${base} itself, so this checkout has no change of its own: its uncommitted files would be measured as the change. Run it in the lane's worktree, on the lane's branch.`
      )
    const mergeBase = (yield* gitStrict(['merge-base', 'HEAD', base], cwd)).trim()
    const committed = lines(
      yield* gitStrict(['diff', '--name-only', '--diff-filter=d', mergeBase, 'HEAD'], cwd)
    )
    const uncommitted = lines(yield* gitStrict(['diff', '--name-only', 'HEAD'], cwd))
    const present = lines(
      yield* gitStrict(['diff', '--name-only', '--diff-filter=d', mergeBase], cwd)
    )
    const untracked = lines(yield* gitStrict(['ls-files', '--others', '--exclude-standard'], cwd))
    const subjects = lines(yield* gitStrict(['log', '--format=%s', `${mergeBase}..HEAD`], cwd))
    const commits = parseLaneCommits(
      yield* gitStrict(
        ['log', '--no-merges', '--format=%x00%s', '--name-only', `${mergeBase}..HEAD`],
        cwd
      )
    )
    const change: LaneChange = {
      base,
      mergeBase,
      files: [...new Set([...present, ...untracked])].sort(),
      committed,
      uncommitted,
      untracked,
      subjects,
      commits,
    }
    return change
  }).pipe(
    Effect.catchTag('LaneGitError', (error) =>
      Effect.succeed(refused(`${error.message}. The change could not be measured.`))
    )
  )

/** One line naming what was measured and where each file came from. Pure. */
export const describeLaneChange = (change: LaneChange, shown = 12): readonly string[] => {
  const head = `${change.files.length} file(s) against ${change.base} (merge base ${change.mergeBase.slice(0, 10)}): ${change.committed.length} in ${change.subjects.length} commit(s) of this branch, ${change.uncommitted.length} uncommitted, ${change.untracked.length} untracked.`
  const listed = change.files.slice(0, shown)
  const more = change.files.length - listed.length
  return [head, ...listed.map((file) => `  ${file}`), ...(more > 0 ? [`  … ${more} more`] : [])]
}

/**
 * The unified diff of the given files against a commit (for {@link diffMovesExports}).
 * Strict: a failed diff is a {@link LaneGitError}, never '' read as "no export moved".
 */
export const diffAgainst = (cwd: string, commit: string, files: readonly string[]) =>
  files.length === 0
    ? Effect.succeed('')
    : gitStrict(['diff', '--no-ext-diff', commit, '--', ...files], cwd)

/** `bun fmt --list-files` failed or did not start: the files it covers are unknown. */
export class LaneFormatError extends Data.TaggedError('LaneFormatError')<{
  readonly message: string
}> {}

/**
 * The subset of `files` `bun fmt` covers (it errors on a file it has no parser for).
 *
 * `--list-files` is a listing, not a check: measured on Bun 1.4.5 it exits 0
 * for an unformatted file, a file that does not parse, a file with no parser,
 * an ignored file and a missing path alike, printing only the covered ones.
 * "Needs formatting" (exit 1) belongs to `--check` and `--list-different`
 * (`FORMAT_EXIT` in `scripts/lib/format.ts`). So any non-zero exit here (2: a
 * bad invocation, an unsupported plugin) or a failure to start is a
 * {@link LaneFormatError}: read as an empty list, it planned Format out.
 */
export const formattableFiles = (cwd: string, files: readonly string[]) =>
  files.length === 0
    ? Effect.succeed([] as readonly string[])
    : spawn(['bun', 'fmt', '--list-files', ...files], {
        cwd,
        throwOnError: false,
        timeout: 2 * MINUTE,
      }).pipe(
        Effect.mapError(
          (error) => new LaneFormatError({ message: `bun fmt --list-files: ${String(error)}` })
        ),
        Effect.filterOrFail(
          (result) => result.exitCode === 0,
          (result) =>
            new LaneFormatError({
              message: `bun fmt --list-files exited ${result.exitCode}: ${result.stderr.trim()}`,
            })
        ),
        Effect.map((result) => lines(result.stdout).filter((file) => files.includes(file)))
      )

// ─── Running one step ────────────────────────────────────────────────────────

export interface StepRun {
  readonly step: GateStep
  readonly exitCode: number
  /** stdout then stderr, as written to the log. */
  readonly output: string
  readonly durationMs: number
  readonly logPath: string
  readonly timedOut: boolean
}

/** Run one step, capture its whole output to `<logDir>/<index>-<id>.log`. */
export const runStep = (step: GateStep, index: number, cwd: string, logDir: string) =>
  Effect.gen(function* () {
    const started = Date.now()
    mkdirSync(logDir, { recursive: true })
    const logPath = join(logDir, `${String(index + 1).padStart(2, '0')}-${step.id}.log`)
    const run = yield* spawn(step.argv, {
      cwd,
      env: { ...getExtendedEnv(), ...step.env },
      timeout: step.timeoutMs,
      throwOnError: false,
    }).pipe(
      Effect.map((result) => ({
        exitCode: result.exitCode,
        output: `${result.stdout}\n${result.stderr}`,
        timedOut: false,
      })),
      Effect.catch((error) =>
        Effect.succeed({
          exitCode: 1,
          output:
            error._tag === 'CommandTimeoutError'
              ? `Cut off after ${error.timeoutMs} ms: the step verified nothing.`
              : `Failed to start: ${String(error)}`,
          timedOut: error._tag === 'CommandTimeoutError',
        })
      )
    )
    writeFileSync(logPath, `$ ${step.argv.join(' ')}\n\n${run.output}`)
    const done: StepRun = { step, ...run, durationMs: Date.now() - started, logPath }
    return done
  })

/** The `--base` value of a `bun test:e2e:domain --suggest` request, or `undefined`; a string error when malformed. */
export const suggestBase = (
  argv: readonly string[]
): { readonly base: string | undefined } | { readonly error: string } => {
  const index = argv.indexOf('--base')
  if (index === -1) return { base: undefined }
  const base = argv[index + 1]
  return base === undefined || base.startsWith('-')
    ? { error: 'e2e-run: --base needs a branch name' }
    : { base }
}
