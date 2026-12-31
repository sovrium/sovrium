#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Code Quality Check (Tier 1) - runs formatting, linting, workflow linting, dependency audit,
 * type checking, Effect diagnostics, unit tests, Knip (unused code), test-file presence, and smart
 * E2E regression tests
 *
 * This is Tier 1 of the two-tier quality pipeline:
 *   Tier 1: bun run quality     → Code quality (format, lint, audit, types, tests, knip, test-file presence, e2e)
 *   Tier 2: bun run progress    → Content quality + reporting (specs, user stories, SPEC-PROGRESS.md)
 *   Both:   bun run check:all   → quality && progress --strict
 *
 * Usage:
 *   bun run quality                   # Run all checks (Effect diagnostics included by default)
 *   bun run quality <file>            # Run checks on specific file (ESLint, TypeScript, unit tests only)
 *   bun run quality --help            # Print every accepted flag and exit (runs nothing)
 *   bun run quality --wait            # Queue behind another run holding the machine-wide lock
 *   bun run quality --skip-format     # Skip the Format check (bun fmt, ADR-049)
 *   bun run quality --skip-e2e        # Skip E2E tests entirely
 *   bun run quality --skip-test-presence  # Skip test-file presence check (gradual adoption)
 *   bun run quality --skip-coverage       # Back-compat alias for --skip-test-presence
 *   bun run quality --skip-workflows  # Skip workflow linting (actionlint and the required-check rule)
 *   bun run quality --skip-audit      # Skip dependency vulnerability audit (bun audit)
 *   bun run quality --skip-drift      # Skip the ENTIRE consolidated drift gate (scripts/quality/check-drift.ts)
 *   bun run quality --skip-generated-assets-drift # Skip committed embedded-asset staleness check only
 *   bun run quality --skip-schema-drift # Skip public JSON Schema snapshot staleness check only
 *   bun run quality --skip-embedded-ts-drift # Skip embedded TypeScript stdlib sentinel drift check only
 *   bun run quality --skip-sandbox-globals-drift # Skip code-action sandbox globals vs validator prelude drift check only
 *   bun run quality --skip-sqlite-coverage-drift # Skip SQLite dual-dialect coverage-doc drift check only
 *   bun run quality --skip-docs-links-drift # Skip broken-relative-markdown-link drift check only
 *   bun run quality --skip-doc-version-drift # Skip the doc/CLAUDE.md version-header drift check only
 *   bun run quality --skip-docs-cli-drift # Skip documented-CLI-command-does-not-exist drift check only
 *   bun run quality --skip-knip       # Skip Knip unused code detection
 *   bun run quality --skip-effect-diagnostics # Skip the Effect Diagnostics gate (@effect/tsgo)
 *   bun run quality --skip-declaration-emit # Skip the .d.ts declaration-emit gate
 *   bun run quality --no-cache        # Disable all caching (ESLint, Declaration Emit, Knip)
 *   bun run quality src/index.ts      # Example: check specific file
 *
 * Smart E2E Detection:
 * - Detects changed files (local: uncommitted changes, CI: diff from main branch)
 * - Maps source file changes to related E2E specs
 * - Runs @regression E2E tests only for affected specs (fast feedback)
 * - Skips E2E if no specs or related source files changed
 *
 * Knip (Unused Code Detection):
 * - Detects unused files, dependencies, and exports
 * - Uses knip.json configuration for project entry points
 * - Use --skip-knip to bypass this check
 *
 * Effect Diagnostics (@effect/tsgo):
 * - Runs `effect-tsgo diagnostics` over tsconfig.tsgo.json (file mode: `--lspconfig`), the
 *   Effect language service. NO `effect-tsgo patch` and NO `prepare` hook are involved:
 *   the CLI is self-contained, so nothing mutates a local TypeScript install.
 * - Fails on ANY Effect diagnostic — error, warning OR message. This CANNOT be read off
 *   the CLI's exit code, which is non-zero for error-level only; the three counts are
 *   parsed from the `N errors, N warnings and N messages.` summary line, and a missing
 *   summary line fails too. Severity tiering still lives per-rule in the `plugins` entry
 *   of tsconfig.tsgo.json, but it decides only how a diagnostic is LABELLED, not whether
 *   it fails — the escape hatch for a deliberate exception is a per-line
 *   `// @effect-diagnostics-next-line <rule>:off` with a stated reason. Two things about
 *   that directive, neither reported by any tool when you get them wrong: it takes the
 *   BARE rule name (an `effect/` prefix is silently ignored, so
 *   `effect/preferSchemaOverJson:off` suppresses nothing), and `next-line` means exactly
 *   the next line — a directive above the enclosing call rather than above the flagged
 *   expression is inert. Note that tsgo DOES police its own dead directives: a
 *   correctly-spelled one naming a rule that produces no diagnostic there emits
 *   `effect(377000): @effect-diagnostics directive has no effect`, which fails this gate —
 *   so add a directive WITH the rule that needs it, never in advance of one. A MISSPELLED
 *   directive parses as nothing and is invisible to 377000 too. Verify a new one by
 *   deleting it and confirming the diagnostic appears. That file exists ONLY to keep the
 *   `plugins` entry away from `tsc`. See tsconfig.tsgo.json's header.
 * - It runs BY DEFAULT because it is fast enough to (about half a minute).
 * - Use --skip-effect-diagnostics to bypass.
 *
 * Dependency Audit (Supply-Chain):
 * - Runs `bun audit --json` per lockfile scope — root `bun.lock` and `desktop/bun.lock`, concurrently
 *   (queries the npm registry → needs network)
 * - Filters each report against its scope's baseline (`.audit-ignore`, `desktop/.audit-ignore`);
 *   fails on any advisory NOT listed there. `desktop/src-tauri/Cargo.lock` is not audited
 * - To accept a known advisory: add its GHSA ID to `.audit-ignore` with a `#` justification (human review)
 * - Use --skip-audit for offline runs (also auto-passes if the registry is unreachable)
 *
 * Test File Presence:
 * - Enforces that every domain-layer source file has a co-located *.test.ts sibling
 * - This is a test-FILE presence invariant, NOT a line/branch coverage threshold
 *   (no coverageThreshold is configured anywhere; a present-but-empty test passes)
 * - Fails if any domain source file is missing its corresponding .test.ts file
 * - Use --skip-test-presence (alias: --skip-coverage) for gradual adoption
 *
 * Performance optimizations:
 * - Uses fail-fast strategy: runs checks sequentially, stops immediately on first failure, and the close names every gate it did not reach
 * - Uses ESLint cache for faster subsequent runs (disable with --no-cache)
 * - Checks formatting with `bun fmt` (ADR-049): whole tree, no cache, ~1s
 * - Type checks with `bun check` (ADR-044): whole program, no cache, ~2s
 * - Skips checks for comment-only changes (file mode)
 * - For file mode: runs ESLint, TypeScript, and unit tests in parallel
 * - Smart E2E detection prevents running all E2E tests on every change
 * - Provides clear success/failure feedback
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  formatDuration,
  inflect,
  printJournalError,
  printStderr,
} from '@/infrastructure/logging/cli-output'
import { runDependencyAudit } from '../lib/dependency-audit'
import { DRIFT_SKIP_FLAGS, type QualityStepName } from '../lib/drift/registry-names'
import { E2E_DATABASE_ENV } from '../lib/e2e-database'
import { droppedSpecsHint, listSpecCorpus, planLocalE2E } from '../lib/e2e-selection'
import { takeWorktreeE2eLockAt } from '../lib/e2e-worktree-lock'
import { CommandService, CommandServiceLive } from '../lib/effect/command-service'
import {
  CoverageService,
  CoverageServiceLive,
  DEFAULT_LAYERS,
  emptyLayers,
} from '../lib/effect/coverage-service'
import { FileSystemService, FileSystemServiceLive } from '../lib/effect/file-system-service'
import { GitService, GitServiceLive } from '../lib/effect/git-service'
import {
  LoggerServicePretty,
  defaultLoggerConfig,
  journal,
  journalError,
  journalWarning,
  opening,
} from '../lib/effect/logger-service'
import { SpecMappingService, SpecMappingServiceLive } from '../lib/effect/spec-mapping-service'
import { describeStepFailure, runSteps } from '../lib/effect/steps'
import { timeoutMessage } from '../lib/load-aware-budget'
import { UNIT_COMMAND, currentStepBudgets, e2eStepBudget, stepBudget } from '../lib/quality-budgets'
import { handleQualityCommandLine } from '../lib/quality-cli'
import { holdQualityLock } from '../lib/quality-lock'
import { QualityCheckFailedError, plannedGates, printSummary } from '../lib/quality-report'
import { gateWork, reportToolFailure, tagOf } from '../lib/tool-output'
import {
  BUN_CHECK_COMMAND,
  bunCheckRun,
  declarationCheckCommand,
  completedRun,
  describeDiagnosticFailure,
  describeSkippedFiles,
  effectDiagnosticsCommand,
  effectFileTarget,
  formatDiagnosticReport,
  parseCheckedFileCount,
  parseDiagnosticCounts,
  describeTypeScriptFailure,
  incompleteRun,
  isTypeScriptCheckSuccessful,
  TSC_HEAP_FLAG,
} from '../lib/typescript-check-outcome'
import { E2E_SELECTION_FLOOR, gateReportFile } from './check-e2e-ran'
import { gateFormat } from './check-format'
import type { LayerConfig } from '../lib/effect/coverage-service'
import type { LoggerService as LoggerServiceType } from '../lib/effect/logger-service'
import type { Step, StepOutcome } from '../lib/effect/steps'
import type { LoadAwareBudget, QualityStepBudgets } from '../lib/quality-budgets'
import type { CheckResult } from '../lib/quality-report'
import type { EffectDiagnosticsTarget, TscRunResult } from '../lib/typescript-check-outcome'
import type { Verdict } from './check-e2e-ran'

/**
 * The knip invocation, with its cache SALTED by the config that decides what
 * knip even looks at.
 *
 * Knip 6.27 supports `--cache` and its own `FileEntryCache` is metadata-only —
 * size and mtime, with no content option — and, worse, the cache namespace is
 * keyed on the KNIP PACKAGE VERSION alone, not on `knip.config.ts`. So editing
 * an entry point or an ignore pattern with the cache warm yields stale results
 * and a green gate over a question knip never re-asked.
 *
 * Salting the LOCATION with a hash of the config fixes that without patching
 * knip: a changed config is a different directory, so the stale entries are not
 * consulted rather than being trusted. The hash follows the argument
 * `scripts/build/binary-build-stamp.ts` already makes for content over mtime.
 *
 * `bun run clean` deliberately stays UNCACHED. It is the "show me everything"
 * command, the one reached for when the gate's answer is in doubt, and the same
 * reasoning that makes `bun run quality --no-cache` the pre-merge sanity run
 * makes an always-cold `clean` the right default.
 */
/** The repository root, for reading a config this file salts a cache with. */
const PROJECT_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

const knipCommand = (noCache: boolean): readonly string[] => {
  if (noCache) return ['bunx', 'knip']
  const salt = createHash('sha256')
    .update(readFileSync(join(PROJECT_ROOT, 'knip.config.ts'), 'utf8'))
    .digest('hex')
    .slice(0, 12)
  return ['bunx', 'knip', '--cache', '--cache-location', `node_modules/.cache/knip-${salt}`]
}

/**
 * Degradations the run survived, collected for the closing banner.
 *
 * A `⚠` emitted mid-run scrolls away above however many lines follow it, which
 * is exactly why `install.sh` collects its warnings in a shell variable and
 * lets the closing banner render them (T38). The journal still carries each one
 * at the moment it happened; this is the second showing, and the only thing the
 * banner adds that the journal did not already say.
 */
const RUN_WARNINGS: string[] = []

/** Journal a degradation AND keep it for the close. */
const warnOnce = (tag: string, text: string) =>
  Effect.flatMap(journalWarning(tag, text), () =>
    Effect.sync(() => {
      RUN_WARNINGS.push(text.split('\n')[0] ?? text)
    })
  )

/**
 * Upper bound on how many related specs a single smart-E2E run will execute.
 *
 * A change under `src/presentation/islands/` maps to the whole
 * `specs/design-system/component-types/**` tier (~30 files, hundreds of visual
 * baselines), which is far too slow for a pre-commit gate. The cap keeps the
 * local loop usable; anything dropped is logged explicitly with the command to
 * run it in full, so a bounded run never reads as complete coverage.
 *
 * Three facts set the number, at 6 workers with `--grep @regression`:
 *
 *  - A few specs more are FREE: wall clock is set by the number of 6-wide ROUNDS
 *    plus a fixed boot of about 30s, not by the spec count.
 *  - 24 gives the heaviest *fully coverable* case headroom: a change under
 *    `src/infrastructure/css/` maps to about 20 specs (theming and
 *    design-system), and a new theming spec must not start truncating it.
 *  - It does not touch the E2E time budget, which is
 *    `min(1_500_000, 180_000 + n * 120_000)` and already saturates at n = 11.
 *    Every value of this constant from 11 upward runs against the same 25-minute
 *    ceiling, so the cap is not what bounds the timeout.
 *
 * Raising it much further buys nothing. A one-file edit under
 * `src/presentation/render/page/**` selects several hundred specs; no cap below
 * that stops truncating, and running them all takes about ten minutes. So what
 * matters is WHAT the cap keeps (`orderRankedSpecs` in
 * `scripts/lib/effect/spec-mapping-service.ts`) rather than how much.
 */
const MAX_E2E_SPECS = 24

/**
 * E2E decision result
 */
interface E2EDecision {
  readonly run: boolean
  readonly specs: readonly string[]
  readonly reason: string
}

/**
 * CLI options for quality checks
 */
interface QualityOptions {
  readonly file?: string
  readonly skipE2E: boolean
  readonly skipCoverage: boolean
  readonly skipWorkflows: boolean
  readonly skipAudit: boolean
  /** Skip the ENTIRE consolidated drift gate (all checks). */
  readonly skipDrift: boolean
  /**
   * Granular `--skip-*` drift flags to forward, read from `DRIFT_SKIP_FLAGS`, never
   * restated: a hand-kept list would stop forwarding a newly registered check.
   */
  readonly driftSkipFlags: readonly string[]
  readonly skipKnip: boolean
  readonly skipFormat: boolean
  readonly skipEffectDiagnostics: boolean
  readonly noCache: boolean
}

/**
 * Parse command line arguments
 */
const parseArgs = (): QualityOptions => {
  const args = process.argv.slice(2)
  return {
    // `-` not `--`: a single-dash flag (`-h`) is never the file target.
    file: args.find((a) => !a.startsWith('-')),
    skipE2E: args.includes('--skip-e2e'),
    // `--skip-test-presence` is the accurate flag name; `--skip-coverage` is kept
    // as a back-compat alias so existing CI invocations keep working.
    skipCoverage: args.includes('--skip-test-presence') || args.includes('--skip-coverage'),
    skipWorkflows: args.includes('--skip-workflows'),
    skipAudit: args.includes('--skip-audit'),
    skipDrift: args.includes('--skip-drift'),
    driftSkipFlags: DRIFT_SKIP_FLAGS.filter((flag) => args.includes(flag)),
    skipKnip: args.includes('--skip-knip'),
    skipFormat: args.includes('--skip-format'),
    skipEffectDiagnostics: args.includes('--skip-effect-diagnostics'),
    noCache: args.includes('--no-cache'),
  }
}

/**
 * Check if file is a TypeScript file
 */
const isTypeScriptFile = (filePath: string): boolean => {
  const ext = extname(filePath)
  return ext === '.ts' || ext === '.tsx'
}

/**
 * Remove all comments from TypeScript code
 */
const stripComments = (code: string): string => {
  // Remove single-line comments
  let stripped = code.replace(/\/\/.*$/gm, '')

  // Remove multi-line comments
  stripped = stripped.replace(/\/\*[\s\S]*?\*\//g, '')

  // Remove JSDoc comments
  stripped = stripped.replace(/\/\*\*[\s\S]*?\*\//g, '')

  return stripped
}

/**
 * Check if only comments changed in a file using git diff
 */
const isCommentOnlyChange = (filePath: string) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const fs = yield* FileSystemService

    // Check if file is tracked by git.
    //
    // `--error-unmatch` exits non-zero precisely when the path is UNTRACKED, so
    // the failure is the answer being asked for rather than something going
    // wrong. Treating it as untracked is also the safe direction: an untracked
    // file skips no checks.
    // effect-swallow: a non-zero `git ls-files --error-unmatch` means untracked
    const tracked = yield* cmd
      .exec(`git ls-files --error-unmatch "${filePath}"`, { throwOnError: false })
      .pipe(
        Effect.map((output) => output.trim().length > 0),
        Effect.orElseSucceed(() => false)
      )

    if (!tracked) {
      // New file, not tracked - run checks
      return false
    }

    // Get the current version.
    //
    // An unreadable file yields '' , which cannot equal the HEAD content and so
    // forces the checks to RUN. The swallow can only ever make this stricter —
    // it never causes a file to be skipped.
    // effect-swallow: an unreadable file compares unequal and so runs the checks
    const currentContent = yield* fs.readFile(filePath).pipe(Effect.orElseSucceed(() => ''))

    // Get the HEAD version.
    //
    // `git show HEAD:<path>` exits non-zero for a path that does not exist in
    // HEAD — a newly added file — and the empty string is read three lines
    // below as exactly that, which then runs the checks.
    // effect-swallow: a path absent from HEAD is a new file, handled just below
    const headContent = yield* cmd
      .exec(`git show HEAD:"${filePath}"`, { throwOnError: false })
      .pipe(
        Effect.map((output) => output.trim()),
        Effect.orElseSucceed(() => '')
      )

    if (headContent.length === 0) {
      // File doesn't exist in HEAD (newly added) - run checks
      return false
    }

    // Strip comments from both versions
    const currentStripped = stripComments(currentContent).trim()
    const headStripped = stripComments(headContent).trim()

    // If stripped versions are identical, only comments changed
    return currentStripped === headStripped
  })

/**
 * Find test file for a given source file
 */
const findTestFile = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemService
    const dir = dirname(filePath)
    const base = basename(filePath).replace(/\.(ts|tsx)$/, '')

    const testPatterns = [
      filePath.replace(/\.(ts|tsx)$/, '.test.ts'),
      filePath.replace(/\.(ts|tsx)$/, '.test.tsx'),
      join(dir, `${base}.test.ts`),
      join(dir, `${base}.test.tsx`),
    ]

    for (const pattern of testPatterns) {
      const exists = yield* fs.exists(pattern)
      if (exists) {
        return pattern
      }
    }

    return null
  })

/**
 * Heap bump for the spawned ESLint child.
 *
 * A cold whole-repo `eslint .` materializes the type-aware `projectService`
 * program (functional.config.ts) over the entire src + specs + the
 * Effect/React/Drizzle/Better-Auth type universe. That program is the dominant
 * memory consumer (with projectService removed, the same cold run uses ~0.5 GB
 * and finishes in ~2 s); with it, a measured cold whole-repo run COMPLETES at a
 * 16 GB heap with peak RSS ~13.25 GB, but OOM-crashes under Node's ~4 GB default.
 *
 * 12288 MB is the largest value that respects the 16 GB CI runner's RAM (GP1-S);
 * on a 48 GB local dev machine it is comfortable. CAVEAT: the measured ~13.25 GB
 * peak exceeds 12 GB, so on CI this bump alone is NOT guaranteed to clear the OOM —
 * the durable fix is to bound the type-aware `projectService` program (it currently
 * spans the whole repo via functional.config.ts + the root tsconfig). See the
 * extended note in eslint/import.config.ts. This bump is the safe-as-possible
 * mitigation until that program is scoped.
 *
 * Injected via NODE_OPTIONS into the ESLint AND tsc children only: both are Node
 * CLIs (tsc runs under Volta's node via its shebang, even when launched as
 * `bunx tsc`) and OOM-crash at Node's ~4 GB default on this repo's type graph.
 * The Bun orchestrator that runs this script must never receive
 * --max-old-space-size (Bun rejects the flag).
 */
/**
 * The Lint gate's command: `scripts/quality/check-lint.ts` (ADR-159), which runs
 * `bun lint` and then the narrow typed ESLint pass, each with
 * `--pass-on-unpruned-suppressions` (a repaired grandfathered violation must not
 * break the build; a NEW one still exceeds its file's count and fails) and
 * judges both as one `--max-warnings 0` verdict. It sets the narrow pass's
 * Node heap itself. `--no-cache` reaches the narrow pass, the only one with a
 * cache (`bun lint` keeps none). Shrink the suppressions with
 * `bun run lint:prune-suppressions`.
 */
const lintCommand = (noCache: boolean, paths: readonly string[] = []): readonly string[] => [
  'bun',
  'run',
  'scripts/quality/check-lint.ts',
  ...(noCache ? ['--no-cache'] : []),
  ...paths,
]

const NODE_HEAP_ENV = { NODE_OPTIONS: TSC_HEAP_FLAG } as const

/**
 * Run a single quality check command
 *
 * @param acceptExitCodes - Additional exit codes to treat as success (e.g., [2] for TypeScript warnings)
 */
const runCheck = (
  name: string,
  command: readonly string[],
  // REQUIRED, and a budget rather than a number: every limit in this pipeline
  // stretches with machine load (see `stepBudgets`), and a bare number here is
  // how one would quietly stop doing so.
  budget: LoadAwareBudget,
  acceptExitCodes: readonly number[] = [],
  // Extra env vars merged onto the spawned child's environment. Used to inject
  // NODE_OPTIONS=--max-old-space-size into the ESLint child ONLY — never onto the
  // Bun orchestrator running this script (Bun rejects Node's --max-old-space-size).
  extraEnv: Record<string, string> = {}
) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const startTime = Date.now()

    yield* journal(tagOf(name), `${gateWork(name)}…`)

    // Merge extraEnv onto the current process env so the child inherits PATH etc.
    // (CommandService.spawn replaces env wholesale when `env` is provided).
    const childEnv =
      Object.keys(extraEnv).length > 0
        ? { ...(process.env as Record<string, string>), ...extraEnv }
        : undefined

    // Convert command failures into successful values carrying the exit code
    // and stderr, so the downstream `acceptExitCodes` check can distinguish
    // truly failing exit codes from exit codes a given tool uses for warnings.
    const result = yield* cmd
      .spawn(command, { timeout: budget.ms, throwOnError: false, env: childEnv })
      .pipe(
        Effect.catchTags({
          CommandTimeoutError: () =>
            Effect.succeed({
              exitCode: 1,
              stdout: '',
              stderr: timeoutMessage(name, budget),
            }),
          CommandSpawnError: (e) =>
            Effect.succeed({
              exitCode: 1,
              stdout: '',
              stderr: e.cause ? String(e.cause) : `Failed to spawn command`,
            }),
          CommandFailedError: (e) =>
            Effect.succeed({
              exitCode: e.exitCode,
              stdout: e.stdout,
              stderr: e.stderr,
            }),
        })
      )

    const duration = Date.now() - startTime
    // Exit code 0 is always success; accept additional codes (e.g., 2 for TypeScript warnings)
    const isSuccess = result.exitCode === 0 || acceptExitCodes.includes(result.exitCode)

    // The FAILURE REPORT MUST CARRY BOTH STREAMS.
    //
    // ESLint — like Prettier, and like every formatter-style CLI — writes its
    // findings to STDOUT and leaves stderr empty; only a crash goes to stderr.
    // Reading `result.stderr` alone would report a genuine lint failure as
    // `ESLint failed (124000ms)` and NOTHING else, which reads as an
    // infrastructure timeout.
    //
    // `runTypeScriptCheck` below prints both streams for the same reason.
    const failureOutput = [result.stdout, result.stderr]
      .map((stream) => stream.trim())
      .filter((stream) => stream.length > 0)
      .join('\n')

    const checkResult: CheckResult = {
      name,
      success: isSuccess,
      duration,
      error: isSuccess ? undefined : failureOutput,
    }

    if (isSuccess) {
      yield* journal(tagOf(name), `Passed in ${formatDuration(duration)}`)
    } else {
      yield* reportToolFailure(name, `Failed in ${formatDuration(duration)}.`, failureOutput)
    }

    return checkResult
  })

/**
 * Run the TypeScript gate on plain exit-code semantics.
 *
 * `ranToCompletion` is read beside the exit code: it separates "the checker ran
 * and found nothing" from "the checker never produced output", which look
 * identical and mean opposite things. See
 * `scripts/lib/typescript-check-outcome.ts`.
 */
const runTypeScriptCheck = (
  command: readonly string[],
  // Display name. Two steps run `tsc` with different jobs and fail for
  // different reasons, so a shared label would name the wrong config.
  label: string,
  budget: LoadAwareBudget,
  // Merged onto the child: tsc is a Node CLI and OOMs at the ~4 GB default on
  // this type graph. `bun check` is not Node and passes `{}`.
  extraEnv: Record<string, string> = NODE_HEAP_ENV,
  // How a finished run becomes a result; `bunCheckRun` adds the file floor.
  complete: typeof completedRun = completedRun
) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const startTime = Date.now()

    yield* journal(tagOf(label), `${gateWork(label)}…`)

    // Merge extraEnv onto the current process env so the child inherits PATH etc.
    // (CommandService.spawn replaces env wholesale when `env` is provided).
    const childEnv =
      Object.keys(extraEnv).length > 0
        ? { ...(process.env as Record<string, string>), ...extraEnv }
        : undefined

    // `ranToCompletion` is what separates "tsc ran and found nothing" from
    // "tsc never produced output". They look identical (empty stdout) and mean
    // opposite things, so the distinction is carried explicitly rather than
    // inferred — see typescript-check-outcome.ts.
    const result: TscRunResult = yield* cmd
      .spawn(command, { timeout: budget.ms, throwOnError: false, env: childEnv })
      .pipe(
        Effect.map(complete),
        Effect.catchTags({
          CommandTimeoutError: () => Effect.succeed(incompleteRun(timeoutMessage(label, budget))),
          CommandSpawnError: (e) =>
            Effect.succeed(incompleteRun(e.cause ? String(e.cause) : 'Failed to spawn command')),
          CommandFailedError: (e) => Effect.succeed(complete(e)),
        })
      )

    const duration = Date.now() - startTime
    const isSuccess = isTypeScriptCheckSuccessful(result)

    const checkResult: CheckResult = {
      name: label,
      success: isSuccess,
      duration,
      error: describeTypeScriptFailure(result),
    }

    if (isSuccess) {
      yield* journal(tagOf(label), `Passed in ${formatDuration(duration)}`)
    } else if (result.ranToCompletion) {
      yield* reportToolFailure(
        label,
        `Failed in ${formatDuration(duration)}.`,
        [result.stdout, result.stderr].join('\n')
      )
    } else {
      // An incomplete run needs a visibly DIFFERENT message from a type error.
      // "TypeScript failed" plus empty output sends the reader hunting for
      // errors that were never detected.
      yield* reportToolFailure(
        label,
        `Did not complete in ${formatDuration(duration)} — no type was checked.`,
        describeTypeScriptFailure(result) ?? ''
      )
    }

    return checkResult
  })

/**
 * Run the Effect Diagnostics gate (`@effect/tsgo`).
 *
 * ## Why the exit code alone is NOT the success condition
 *
 * The Effect diagnostics only activate when tsconfig.tsgo.json carries
 * `"plugins": [{ "name": "@effect/language-service" }]`. Delete that entry and
 * the CLI does not complain — it reports
 *
 * ```text
 * Checked 0 files out of 4294 files.
 * 0 errors, 0 warnings and 0 messages.
 * ```
 *
 * and **exits 0**. So does a run whose `--project` points at a tsconfig with an
 * empty `include`. A gate that trusts the exit code would report a confident
 * green while inspecting nothing.
 *
 * The checked-file count is therefore an explicit precondition: in PROJECT mode
 * a run that checked zero files FAILS and says why. It is deliberately a
 * separate signal rather than an inference from "no diagnostics were printed",
 * because "inspected everything and found nothing" and "inspected nothing"
 * produce byte-identical diagnostic output and mean opposite things.
 *
 * In FILE mode a zero count with no `Skipped N files` line is a skip. That line
 * FAILS in either mode: a bare `--file` run printed it for every file (it reads
 * tsconfig.json, which has no plugin), hence `--lspconfig` — see `effectLspConfig`.
 *
 * ## What fails the build
 *
 * ANY Effect diagnostic — error, warning, or message. The census is zero across
 * the repo, and a zero that nothing defends drifts back.
 *
 * This CANNOT be read off the exit code. `effect-tsgo diagnostics` exits
 * non-zero for error-level diagnostics only, so `0 errors, 7 warnings and 2017
 * messages.` exits 0 and is indistinguishable, exit-code-wise, from a clean run.
 * The counts are therefore parsed from the summary line, and a MISSING summary
 * line fails too — same rule as the checked-file count: output this gate cannot
 * recognise is not evidence that everything was fine.
 *
 * The exit code is still consulted, as a second, independent signal: a non-zero
 * exit with a clean-looking summary means something went wrong that the summary
 * does not describe.
 *
 * Per-rule severity lives in tsconfig.tsgo.json, never here — but it only
 * controls how a diagnostic is LABELLED, not whether it fails. Setting a rule to
 * `off` there is the one thing that makes it stop counting, which is why the
 * honest escape hatch for a deliberate exception is a per-line
 * `// @effect-diagnostics-next-line <rule>:off` carrying a stated reason, not a
 * repo-wide severity downgrade.
 *
 * A corollary of "severity only labels": a rule whose `defaultSeverity` is
 * `suggestion` or `warning` is ALREADY enforced by this gate. Nothing has to be
 * added to tsconfig.tsgo.json to make `runEffectInsideEffect`,
 * `leakingRequirements` or `scopeInLayerEffect` fail a build. Only a rule at
 * `off` needs an entry, and since this gate has no baseline mechanism, such a
 * rule can be switched on only once its count is already zero.
 *
 * Note also that `--severity` is NOT a display filter: `--severity message`
 * hides an error-level diagnostic AND flips the exit code to 0, so passing it
 * from this gate would be a silent way to make the whole check vacuous. It is
 * not passed.
 */
const runEffectDiagnostics = (target: EffectDiagnosticsTarget, budget: LoadAwareBudget) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const startTime = Date.now()

    yield* journal('effect-diagnostics', `${gateWork('Effect Diagnostics')}…`)

    const command = [...effectDiagnosticsCommand(target)]

    const result = yield* cmd.spawn(command, { timeout: budget.ms, throwOnError: false }).pipe(
      Effect.map((r) => ({ ...r, ranToCompletion: true })),
      Effect.catchTags({
        CommandTimeoutError: () =>
          Effect.succeed({
            exitCode: 1,
            stdout: '',
            stderr: timeoutMessage('Effect Diagnostics', budget),
            ranToCompletion: false,
          }),
        CommandSpawnError: (e) =>
          Effect.succeed({
            exitCode: 1,
            stdout: '',
            stderr: e.cause ? String(e.cause) : 'Failed to spawn effect-tsgo',
            ranToCompletion: false,
          }),
        CommandFailedError: (e) =>
          Effect.succeed({
            exitCode: e.exitCode,
            stdout: e.stdout,
            stderr: e.stderr,
            ranToCompletion: true,
          }),
      })
    )

    const duration = Date.now() - startTime
    const checkedFiles = parseCheckedFileCount(result.stdout)

    // Ordered so the most misleading failure is reported in its own words. A
    // zero-file run and a clean run are both "exit 0, no diagnostics".
    // A file run with no plugin entry (`lspconfig: ''`) is as vacuous as an empty project.
    const isProjectMode = 'project' in target || target.lspconfig === ''
    const checkedNothing =
      result.ranToCompletion && (checkedFiles === undefined || checkedFiles === 0)
    const vacuous = checkedNothing && isProjectMode
    const skippedFailure = describeSkippedFiles(result.stdout)
    const outOfProgram = checkedNothing && !isProjectMode && skippedFailure === undefined

    // The COUNTS, not the exit code, decide pass/fail: the CLI exits 0 for a run
    // with warnings and messages, which this gate refuses. Skipped
    // entirely when the file is simply out of the program.
    const diagnosticFailure = outOfProgram
      ? undefined
      : (skippedFailure ?? describeDiagnosticFailure(parseDiagnosticCounts(result.stdout)))

    const isSuccess =
      result.ranToCompletion && result.exitCode === 0 && !vacuous && diagnosticFailure === undefined

    // `error` must carry the DIAGNOSTICS, which tsgo writes to stdout — stderr
    // only carries process-level failures.
    const failureDetail = vacuous
      ? `Effect Diagnostics inspected ${checkedFiles ?? 'an unreported number of'} files. ` +
        'The gate cannot pass on a run that checked nothing: confirm tsconfig.tsgo.json still ' +
        'carries `"plugins": [{ "name": "@effect/language-service" }]` and that its ' +
        '`include` resolves to real sources.'
      : [diagnosticFailure ?? '', result.stdout, result.stderr]
          .filter((s) => s.length > 0)
          .join('\n')

    const checkResult: CheckResult = {
      name: 'Effect Diagnostics',
      success: isSuccess,
      duration,
      error: isSuccess ? undefined : failureDetail,
    }

    if (outOfProgram) {
      yield* journal(
        'effect-diagnostics',
        `Skipped in ${formatDuration(duration)} — the file is not in the tsconfig program.`
      )
    } else if (isSuccess) {
      // Print the summary line even on success: it is the proof the gate read a
      // real count rather than an unrecognised blob of output.
      const summary = result.stdout
        .split('\n')
        .filter((line) => /^\d+ errors?, /.test(line.trim()))
        .join(' ')
      yield* journal(
        'effect-diagnostics',
        `Passed in ${formatDuration(duration)}${summary.length > 0 ? ` — ${summary.trim()}` : ''}`
      )
    } else if (!result.ranToCompletion) {
      yield* reportToolFailure(
        'Effect Diagnostics',
        `Did not complete in ${formatDuration(duration)} — no diagnostic was collected.`,
        result.stderr
      )
    } else if (vacuous) {
      yield* reportToolFailure(
        'Effect Diagnostics',
        `Checked no files in ${formatDuration(duration)} — the gate verified nothing.`,
        failureDetail
      )
    } else {
      yield* journalError('effect-diagnostics', `Failed in ${formatDuration(duration)}.`)
      const relevant = formatDiagnosticReport(result.stdout, diagnosticFailure)
      yield* Effect.sync(() => printStderr(relevant.length > 0 ? relevant : failureDetail))
    }

    return checkResult
  })

/**
 * Run quality checks for a specific file
 */
const runFileChecks = (filePath: string, options: QualityOptions) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemService

    // Validate file exists and is TypeScript
    const exists = yield* fs.exists(filePath)
    if (!exists) {
      yield* journalError(
        'quality',
        `No file at ${filePath} — nothing was checked.\nPass a path that exists, or run bun run quality with no argument to check the tree.`
      )
      return yield* new QualityCheckFailedError({ checks: [] })
    }

    if (!isTypeScriptFile(filePath)) {
      yield* journal('quality', `Skipped ${basename(filePath)} — not a TypeScript file.`)
      return []
    }

    // Check if only comments changed
    const commentOnly = yield* isCommentOnlyChange(filePath)
    if (commentOnly) {
      yield* journal('quality', `Skipped ${basename(filePath)} — a comment-only change.`)
      return []
    }

    const fileName = basename(filePath)
    yield* opening(`Running quality checks on ${fileName}`)

    // Run checks in parallel for specific file
    // Note: TypeScript (`bun check`) always checks the entire project, in seconds
    // The Lint gate's driver (ADR-159): `bun lint` plus the narrow typed ESLint pass.
    const fileLintCmd = lintCommand(options.noCache, [filePath])
    const budgets = currentStepBudgets()
    const checks = [
      runCheck('Lint', fileLintCmd, budgets.eslint),
      runTypeScriptCheck(BUN_CHECK_COMMAND, 'TypeScript', budgets.typescript, {}, bunCheckRun),
    ]

    // Effect diagnostics are cheap in single-file mode (~2s, vs ~30s for the
    // whole project) because tsgo builds the program from just this file's
    // dependency closure. `--file` needs an absolute path.
    if (!options.skipEffectDiagnostics) {
      checks.push(
        runEffectDiagnostics(effectFileTarget(resolve(filePath)), budgets.effectDiagnostics)
      )
    }

    // Add test file check if it exists
    const testFile = yield* findTestFile(filePath)
    if (testFile) {
      const testFileName = basename(testFile)
      checks.push(
        runCheck(
          `Unit Test (${testFileName})`,
          ['bun', 'test', testFile, '--bail', '--concurrent'],
          budgets.singleUnitTest
        )
      )
    }

    const results = yield* Effect.all(checks, { concurrency: 'unbounded' })

    return results
  })

/**
 * Determine which E2E specs should run based on changed files.
 *
 * In `local` mode the change set is the working tree UNION this branch's
 * commits over local `main` (see `GitService.getChangedFiles`). Before that
 * union existed, committing your work emptied the change set, and the final
 * pre-merge run — the one you most want to trust — ran zero specs and still
 * summarised green.
 */
const determineE2ESpecs = Effect.gen(function* () {
  const git = yield* GitService
  const mapping = yield* SpecMappingService

  const mode = yield* git.getMode
  const changedFiles = yield* git.getChangedFiles(mode)

  yield* journal(
    'e2e',
    `Detected ${inflect(changedFiles.length, 'changed file')} (mode: ${mode}` +
      `${mode === 'local' ? ', working tree ∪ branch commits vs local main' : ''})`
  )

  if (changedFiles.length === 0) {
    return {
      run: false,
      specs: [],
      reason:
        'no changed files detected — the working tree is clean AND this branch ' +
        'carries no commits over local main',
    } as E2EDecision
  }

  // Get specs that should run based on changed files
  const mappedSpecs = yield* mapping.getSpecsToRun(changedFiles)

  // A FULL-SUITE change (core source, source no rule maps, or the E2E machinery
  // itself) gets the mapped specs, a breadth smoke pass and a WARNING — never
  // a silent zero. See `planLocalE2E` in `scripts/lib/e2e-selection.ts`.
  const plan = planLocalE2E(changedFiles, mappedSpecs, listSpecCorpus())
  const { specs } = plan
  if (plan.warning !== undefined) yield* warnOnce('e2e', plan.warning)

  if (specs.length > 0) {
    // The regression-only intent is enforced by Playwright's own `--grep @regression`
    // at the invocation site — NOT here. A filter on path substrings would silently
    // discard paths the mapping layer has correctly selected: do not put a
    // path-shaped proxy on a tag-shaped question. `specs` arrives in RELEVANCE order,
    // not alphabetical order — pinned specs (rule-enumerated contracts + specs this
    // change set edited directly) first, then a round-robin across the glob groups
    // the matching rules declared. So this prefix is the most-related N, and
    // truncation cannot erase an entire spec tier. See the SELECTION ORDER block in
    // `scripts/lib/effect/spec-selection-order.ts`.
    const capped = specs.slice(0, MAX_E2E_SPECS)
    const dropped = specs.length - capped.length

    if (dropped > 0) {
      // Never truncate silently — a bounded run that reads as full coverage is the
      // same class of defect as the filter above.
      yield* warnOnce(
        'e2e',
        `${specs.length} related specs exceed the ${MAX_E2E_SPECS}-spec cap; ` +
          `${dropped} will NOT run here (kept: the most-related ${capped.length}, ` +
          `round-robined across every matched spec tier). ` +
          droppedSpecsHint(specs.slice(MAX_E2E_SPECS))
      )
    }

    return {
      run: true,
      specs: capped,
      reason:
        (dropped > 0
          ? `${capped.length} of ${inflect(specs.length, 'related spec')} — capped, ${dropped} skipped`
          : `${inflect(specs.length, 'spec')} related to changed files`) + plan.scopeNote,
    } as E2EDecision
  }

  // Reached only when nothing forces the suite AND the rule table selected
  // nothing: every changed file is documentation, tooling or tests. A runtime
  // file never lands here — it is mapped, core, or `unmapped`, and the
  // last two force the branch above (`Spec Mapping Coverage` keeps `unmapped`
  // empty for the tree as committed).
  return {
    run: false,
    specs: [],
    reason: 'no runtime change — docs, tooling or unit tests only',
  } as E2EDecision
})

/**
 * Run the test-file presence check for enabled layers.
 *
 * Enforces that every source file in an enabled layer (currently only `domain`)
 * has a co-located *.test.ts sibling. This is a presence invariant, NOT a
 * line/branch coverage threshold — a present-but-empty test file passes.
 */
const runTestFilePresenceCheck = (layers: readonly LayerConfig[]) =>
  Effect.gen(function* () {
    const coverage = yield* CoverageService
    const startTime = Date.now()

    yield* journal('test-file-presence', `${gateWork('Test File Presence')}…`)

    const results = yield* coverage.checkAll(layers)
    const enabledResults = results.filter((r) => {
      const layer = layers.find((l) => l.name === r.layer)
      return layer?.enabled
    })

    const duration = Date.now() - startTime

    // Vacuity guard, checked BEFORE the missing-test list: a layer that
    // discovered nothing has no missing tests either, so the other order
    // reports the gate clean over a corpus it never read. This guard existed
    // only in `scripts/quality/check-test-file-presence.ts` (the CI shim) until it
    // moved into `CoverageService`, which meant this in-process gate — the one
    // `bun run quality` actually runs — had none.
    const empty = emptyLayers(results, layers)
    if (empty.length > 0) {
      yield* journalError(
        'test-file-presence',
        `${empty.join(', ')} discovered 0 source files — the gate checked nothing.\n` +
          '  Fix discovery (layer path / exclude patterns) rather than trusting this green.'
      )
      return {
        name: 'Test File Presence',
        success: false,
        duration,
        error: `${empty.join(', ')} discovered 0 source files`,
      } as CheckResult
    }

    // Check for failures
    const failures = enabledResults.filter((r) => r.missingTests.length > 0)

    if (failures.length > 0) {
      yield* journalError('test-file-presence', `Failed in ${formatDuration(duration)}.`)
      for (const failure of failures) {
        yield* journal('test-file-presence', `Missing unit tests in ${failure.layer}/:`)
        for (const file of failure.missingTests.slice(0, 5)) {
          yield* journal('test-file-presence', file)
        }
        if (failure.missingTests.length > 5) {
          yield* journal('test-file-presence', `… and ${failure.missingTests.length - 5} more`)
        }
      }
      return {
        name: 'Test File Presence',
        success: false,
        duration,
        error: `Missing tests in: ${failures.map((f) => f.layer).join(', ')}`,
      } as CheckResult
    }

    yield* journal('test-file-presence', `Passed in ${formatDuration(duration)}`)
    return {
      name: 'Test File Presence',
      success: true,
      duration,
    } as CheckResult
  })

/** Every service a quality step can require. */
type QualityServices = CommandService | FileSystemService | CoverageService | LoggerServiceType

/**
 * The full-codebase pipeline, AS DATA.
 *
 * This was nineteen copies of the same six-line block —
 * `push(result); if (!result.success) return results` — plus eight mirrored
 * skip blocks, and the shape cost more than the repetition: a list expressed as
 * control flow cannot be counted, filtered, or given a per-step deadline
 * without editing nineteen places. The order, the commands, the timeouts, the
 * fail-fast behaviour and the skip journal lines are all unchanged; only the
 * spelling is.
 *
 * A step MAY be declared not fail-fast with `continueOnFailure`. None is today:
 * `Guide Config Validation`, the one that was, left with the website docs
 * (ADR-038). The mechanism is kept for the next such step.
 */
const qualitySteps = (
  options: QualityOptions,
  // Read the load ONCE per step list. `runFullChecks` passes it explicitly,
  // after the lock is held; `--help` and flag validation read names only.
  budgets: QualityStepBudgets = currentStepBudgets()
): readonly (Step<CheckResult, never, QualityServices> & {
  readonly name: QualityStepName
  readonly continueOnFailure?: boolean
})[] => [
  {
    name: 'Format',
    skipFlag: '--skip-format',
    timeout: stepBudget(budgets.format),
    run: gateFormat(budgets.format, runCheck), // census first: ./check-format.ts
  },
  {
    // `bun lint` plus the narrow typed ESLint pass (ADR-159, scripts/quality/check-lint.ts).
    name: 'Lint',
    timeout: stepBudget(budgets.eslint),
    run: runCheck('Lint', lintCommand(options.noCache), budgets.eslint),
  },
  {
    // actionlint and the required-check rule (lint:workflows → check-workflow-lint.ts)
    name: 'Workflow Lint',
    skipFlag: '--skip-workflows',
    timeout: stepBudget(budgets.workflowLint),
    run: runCheck('Workflow Lint', ['bun', 'run', 'lint:workflows'], budgets.workflowLint),
  },
  {
    // Global Drift Check — ONE gate consolidating every committed-artifact drift
    // check into a single in-process orchestrator run (scripts/quality/check-drift.ts):
    // design-tokens (DEC-026, unskippable), generated-assets
    // (embedded binary payload — MUTATING save→restore), schema (public JSON Schema
    // snapshot), changelog page, embedded-ts stdlib sentinel, sqlite-coverage doc,
    // docs links (broken relative markdown links), and docs CLI commands
    // (published `sovrium <command>` invocations vs the real dispatch table).
    // The orchestrator runs the pure-read checks at bounded concurrency and the
    // mutating one strictly alone, each under its own deadline, aggregating ALL
    // drift before returning. Granular --skip-*-drift flags are forwarded;
    // --skip-drift skips the whole gate. Fail-fast: a drift failure stops the
    // rest of the pipeline (each check's verbatim regenerate-and-commit command
    // is surfaced via the gate's stderr).
    name: 'Drift Checks',
    skipFlag: '--skip-drift',
    timeout: stepBudget(budgets.drift),
    run: runCheck(
      'Drift Checks',
      ['bun', 'run', 'scripts/quality/check-drift.ts', ...options.driftSkipFlags],
      budgets.drift
    ),
  },
  // NOTE: The DEC-026 prestyled-by-default contract (theme-layer ON ≡ OFF) is
  // asserted directly in `specs/design-system/contract-without-theme-layer.spec.ts`
  // via deterministic per-island computed-style equality. The former
  // `Contract Snapshot Match` step (a flaky whole-viewport pixel gate) was
  // removed in favor of that spec-level assertion.
  {
    // Committed-secret guard (Finding #7): scans EVERY tracked file (minus vendor/, lockfiles,
    // binaries) for key shapes, plus the `.env*` key rule. Pure-text; no network.
    name: 'Committed Secrets',
    timeout: stepBudget(budgets.committedSecrets),
    run: runCheck(
      'Committed Secrets',
      ['bun', 'run', 'scripts/quality/check-env-secrets.ts'],
      budgets.committedSecrets
    ),
  },
  {
    // Dependency audit (supply-chain advisories) — fail-fast against .audit-ignore baseline
    name: 'Dependency Audit',
    skipFlag: '--skip-audit',
    // `bun audit` is spawned under this same budget inside the audit module.
    timeout: stepBudget(budgets.dependencyAudit),
    run: runDependencyAudit(budgets.dependencyAudit),
  },
  {
    // TypeScript check: `bun check`, no cache to bypass (ADR-044).
    name: 'TypeScript',
    timeout: stepBudget(budgets.typescript),
    run: runTypeScriptCheck(BUN_CHECK_COMMAND, 'TypeScript', budgets.typescript, {}, bunCheckRun),
  },
  {
    // Effect Diagnostics (@effect/tsgo)
    // Placed immediately after TypeScript because it builds the same program:
    // running it on a source tree that does not typecheck produces diagnostics
    // derived from broken inference, which is noise, not signal.
    name: 'Effect Diagnostics',
    skipFlag: '--skip-effect-diagnostics',
    timeout: stepBudget(budgets.effectDiagnostics),
    run: runEffectDiagnostics({ project: 'tsconfig.tsgo.json' }, budgets.effectDiagnostics),
  },
  {
    // Declaration Emit — the `.d.ts` transform over `src/`, writing nothing. It
    // catches what the two gates above cannot: TS7056/TS4023/TS4058, where the
    // code is sound but cannot be DESCRIBED in a declaration file. Outside this
    // step, that transform runs ONLY in step 3 of scripts/build/build.ts,
    // reached from the release job alone. Full rationale, and why `noEmit`
    // rather than a throwaway outDir: tsconfig.declaration-check.json. ~30s
    // cold, ~6s warm on its own cache. Placed after Effect Diagnostics so that
    // step keeps its documented adjacency to TypeScript; this one also wants a
    // tree that typechecks.
    name: 'Declaration Emit',
    skipFlag: '--skip-declaration-emit',
    timeout: stepBudget(budgets.declarationEmit),
    run: runTypeScriptCheck(
      declarationCheckCommand(options.noCache),
      'Declaration Emit',
      budgets.declarationEmit
    ),
  },
  {
    // Unit tests. Why 300s idle, `--isolate` and `CI=true`: see UNIT_COMMAND.
    name: 'Unit Tests',
    timeout: stepBudget(budgets.unitTests),
    run: runCheck('Unit Tests', UNIT_COMMAND.argv, budgets.unitTests, [], UNIT_COMMAND.env),
  },
  {
    // Knip (unused code detection)
    name: 'Knip',
    skipFlag: '--skip-knip',
    timeout: stepBudget(budgets.knip),
    run: runCheck('Knip', knipCommand(options.noCache), budgets.knip),
  },
  {
    // Test file presence — every domain source file must have a co-located
    // *.test.ts sibling (presence invariant, not a coverage threshold). Runs
    // in-process, so its budget is the orchestrator margin alone.
    name: 'Test File Presence',
    skipFlag: '--skip-test-presence',
    timeout: stepBudget(budgets.testFilePresence),
    run: runTestFilePresenceCheck(DEFAULT_LAYERS),
  },
]

/**
 * Turn one step outcome into the `CheckResult` the summary is built from.
 *
 * A step that produced a value carries its own verdict. A step that did NOT —
 * because it overran its orchestrator budget, or threw outside the gate's own
 * error handling — has no verdict at all, and is recorded as a failure naming
 * what happened. Reporting it as anything else would be a green gate that never
 * ran.
 */
const toCheckResult = (outcome: StepOutcome<CheckResult>): CheckResult =>
  outcome.value ?? {
    name: outcome.name,
    success: false,
    duration: outcome.durationMs,
    error:
      outcome.failure === undefined
        ? `${outcome.name} produced no result`
        : `${outcome.name} ${describeStepFailure(outcome.failure)}`,
  }

/**
 * The `--skip-*` flags each step answers to, read off the argv that set them.
 *
 * A hand-written `if (options.skipX) flags.add('--skip-x')` per step would be a
 * SECOND list to keep in step with the `skipFlag` field on the step registry,
 * and forgetting a line there would fail nothing. Reading argv makes the step's
 * own `skipFlag` the single source, so a new gate needs nothing here.
 *
 * Flags that match no step's `skipFlag` — `--skip-e2e`, the per-check drift
 * flags forwarded to `check-drift.ts` — land in the set and are simply never
 * consulted. `--skip-coverage` is the one alias: it is spelled differently from
 * the step's `--skip-test-presence`, so it is mapped explicitly.
 */
const skipFlagsFor = (options: QualityOptions): ReadonlySet<string> =>
  new Set([
    ...process.argv.slice(2).filter((arg) => arg.startsWith('--skip-')),
    ...(options.skipCoverage ? ['--skip-test-presence'] : []),
  ])

/**
 * Run quality checks for entire codebase with fail-fast
 * Runs checks sequentially and stops immediately on first failure
 * Includes smart E2E detection and optional test-file presence checking
 */
const runFullChecks = (options: QualityOptions) =>
  Effect.gen(function* () {
    yield* opening('Running quality checks on the entire codebase')

    // ONE load reading for the whole step list, taken after the machine-wide
    // lock is held — so a run that queued behind `--wait` is budgeted for the
    // machine it actually starts on.
    const steps = qualitySteps(options, currentStepBudgets())
    const continueOnFailure = new Set<string>(
      steps.filter((s) => s.continueOnFailure === true).map((s) => s.name)
    )

    const outcomes = yield* runSteps(steps, {
      skip: skipFlagsFor(options),
      // A skipped gate is still LISTED, with a zero duration: the closing
      // summary reports on every gate in the pipeline, and silently dropping
      // one would read as "it passed" rather than "it did not run".
      onSkipped: ({ name }) => ({ name, success: true, duration: 0 }),
      journal: true,
      failFast: true,
      // `runCheck` already journals its own verdict line, so the runner must
      // not add a second one for the same gate.
      onValue: () => ({ ok: true, text: '' }),
      isFailure: (result) => !result.success && !continueOnFailure.has(result.name),
    })

    const results: CheckResult[] = outcomes.map(toCheckResult)

    // Fail-fast: the E2E tail is only reached when every gate above passed.
    if (results.some((r) => !r.success && !continueOnFailure.has(r.name))) {
      return results
    }

    // 9. Smart E2E detection
    const e2eLine = { name: 'E2E Regression Tests', duration: 0 } as const
    if (options.skipE2E) {
      yield* journal('e2e', 'E2E tests skipped — --skip-e2e.')
      results.push({ ...e2eLine, success: true })
      return results
    }

    yield* journal('e2e', 'Analyzing changed files for E2E detection…')
    const e2eDecision = yield* determineE2ESpecs

    if (!e2eDecision.run) {
      // A silent skip inside an otherwise-green summary reads as "E2E passed".
      // It did not run. Say so at warning volume, name what was not covered,
      // and hand over the command that covers it.
      yield* warnOnce(
        'e2e',
        `E2E ran 0 specs (${e2eDecision.reason}) — every @regression spec and ` +
          `every @spec test in the suite is unverified (this gate only ever ` +
          `selects @regression).\nIf this change moved runtime behaviour, run ` +
          `bun test:e2e:domain <dir> for each domain it touches — the full sweep is ` +
          `release-only (.claude/rules/e2e-scope.md).`
      )
      results.push({ ...e2eLine, success: true })
      return results
    }

    yield* journal('e2e', `E2E will run: ${e2eDecision.reason}`)
    for (const spec of e2eDecision.specs.slice(0, 5)) {
      yield* journal('e2e', spec)
    }
    if (e2eDecision.specs.length > 5) {
      yield* journal('e2e', `… and ${e2eDecision.specs.length - 5} more`)
    }

    // Run E2E tests for specific specs (@regression only for speed). Its budget
    // (`e2eStepBudget`, in the call below) scales with the selection, then
    // with the load read NOW — the earlier steps took minutes.

    // Emit a JSON report alongside the human-readable dot output so the gate
    // below has something to read. Without it, "the runner exited 0" is the ONLY
    // evidence this path ever produces — which is evidence of
    // nothing by itself (see scripts/quality/check-e2e-ran.ts).
    const e2eReportPath = join(tmpdir(), `sovrium-e2e-ran-${process.pid}.json`)
    // `bun --bun <cli>`, NOT `bunx playwright`: node_modules/.bin/playwright symlinks to
    // a file whose shebang is `#!/usr/bin/env node`, so `bunx` — and the bare path —
    // hand the run to Node. Spelling the Bun binary with --bun is what puts the runner
    // on Bun (ADR-028); `process.execPath` is the Bun running this script. First this
    // worktree's E2E lock.
    const lock = takeWorktreeE2eLockAt(process.cwd(), 'bun run quality (its Smart E2E step)')
    if (lock?.kind === 'held') {
      yield* journalError('e2e', lock.message)
      results.push({ ...e2eLine, success: false, error: lock.message })
      return results
    }
    if (lock?.notice !== undefined) yield* journal('e2e', lock.notice)
    const e2eResult = yield* runCheck(
      'E2E Regression Tests',
      [
        process.execPath,
        '--bun',
        './node_modules/.bin/playwright',
        'test',
        '--grep',
        '@regression',
        '--reporter=dot,json',
        ...e2eDecision.specs,
      ],
      // Selection-scaled, then stretched by the load read NOW.
      e2eStepBudget(e2eDecision.specs.length),
      [],
      // This step always runs on the databases its specs name: the variable is blanked.
      { PLAYWRIGHT_JSON_OUTPUT_NAME: e2eReportPath, [E2E_DATABASE_ENV]: '' }
    ).pipe(Effect.ensuring(Effect.sync(() => lock?.release())))
    results.push(e2eResult)

    // Assert the runner actually EXECUTED tests.
    //
    // Distinct from the warning above, which fires when zero specs were SELECTED.
    // This covers the opposite case: specs were selected, the runner was handed
    // them, and it executed none of them while exiting 0. The floor here is 1
    // rather than a fixed count because the selection is change-derived — "at
    // least one test ran" is the only assertion about a variable subset that is
    // both true and useful.
    const ranStart = Date.now()
    // `tryPromise`, not `promise`: `gateReportFile` deletes the report after
    // reading it, and an `rm` can reject for reasons a gate cannot rule out.
    // Under `Effect.promise` that rejection would become a DEFECT — it would
    // bypass every handler here and take the whole pipeline down with a stack
    // instead of a verdict. A failed read is itself a gate failure, and saying
    // so is more useful than crashing.
    const ranVerdict = yield* Effect.tryPromise({
      try: () =>
        gateReportFile({
          reportPath: e2eReportPath,
          floor: E2E_SELECTION_FLOOR,
          label: `smart-E2E selection (${inflect(e2eDecision.specs.length, 'spec file')})`,
          consume: true,
        }),
      catch: (error): Verdict => ({
        ok: false,
        message:
          `the smart-E2E report at ${e2eReportPath} could not be read or consumed: ` +
          `${String(error)}. The run is therefore UNVERIFIED, which is a gate failure ` +
          'rather than a pass.',
      }),
    }).pipe(Effect.catch((verdict) => Effect.succeed(verdict)))
    const ranDuration = Date.now() - ranStart
    yield* ranVerdict.ok
      ? journal('e2e-ran-gate', `Passed in ${formatDuration(ranDuration)}`)
      : journalError('e2e-ran-gate', `Failed.\n${ranVerdict.message}`)
    results.push({
      name: 'E2E Ran Gate',
      success: ranVerdict.ok,
      duration: ranDuration,
      error: ranVerdict.ok ? undefined : ranVerdict.message,
    })

    return results
  })

/**
 * Main quality check program
 */
const main = Effect.gen(function* () {
  // Parse command line arguments
  const options = parseArgs()

  const overallStart = Date.now()

  let results: readonly CheckResult[]

  if (options.file && !options.file.startsWith('--')) {
    // Single file mode
    results = yield* runFileChecks(options.file, options)
  } else {
    // Full codebase mode with smart E2E detection
    results = yield* runFullChecks(options)
  }

  const overallDuration = Date.now() - overallStart

  // Skip summary if no checks were run (comment-only change)
  if (results.length === 0) {
    return
  }

  const planned = plannedGates(qualitySteps(options), options)
  yield* printSummary(results, overallDuration, RUN_WARNINGS, planned)
})

// Base services (no dependencies)
const BaseLayer = Layer.mergeAll(
  FileSystemServiceLive,
  CommandServiceLive,
  LoggerServicePretty({ ...defaultLoggerConfig, tag: 'quality' })
)

// Services that depend on base services
const GitLayer = GitServiceLive.pipe(Layer.provide(CommandServiceLive))
const SpecMappingLayer = SpecMappingServiceLive.pipe(Layer.provide(FileSystemServiceLive))
const CoverageLayer = CoverageServiceLive.pipe(Layer.provide(FileSystemServiceLive))

// Main layer combining all services
const MainLayer = Layer.mergeAll(BaseLayer, GitLayer, SpecMappingLayer, CoverageLayer)

// Run the script
const program = main.pipe(
  Effect.provide(MainLayer),
  // Effect.catchIf re-fails nothing it does not handle (tsgo 0.48's
  // catchConditionalRefailToCatchIf asked for it over a conditional re-fail).
  //
  // `QualityCheckFailedError` is the DESIGNED exit path, not a crash: the
  // closing statement has already named which checks failed and what to run,
  // so re-reporting it here would print the same failure twice and, worse,
  // bury it under an Effect stack trace of our own control flow. It re-fails
  // silently and the exit code carries it (T33). Anything else genuinely is a
  // crash and earns the T21 report.
  //
  // `printJournalError` and not `console.error`: Bun paints the latter red on
  // a TTY, which T35 #3 bans and which would make the bytes differ between a
  // terminal and a redirect.
  Effect.catchIf(
    (error: unknown) => !(error instanceof QualityCheckFailedError),
    (error) =>
      Effect.flatMap(
        Effect.sync(() =>
          printJournalError(
            'quality',
            `The quality run could not complete — no verdict was reached.\n${
              error instanceof Error ? (error.stack ?? error.message) : String(error)
            }`
          )
        ),
        () => Effect.fail(error)
      )
  )
)

// ─── Command line, then the machine-wide lock, then the run ───────────────
//
// Both happen BEFORE the program: `--help` must never start a run, an unknown
// flag must never be silently ignored, and a second run must never start while
// another holds the machine. The why of each is in `scripts/lib/quality-cli.ts`
// and `scripts/lib/quality-lock.ts`.
const cliArgs = process.argv.slice(2)
handleQualityCommandLine(cliArgs, qualitySteps(parseArgs()), DRIFT_SKIP_FLAGS)
const releaseLock = await holdQualityLock({ wait: cliArgs.includes('--wait'), cwd: process.cwd() })

const exitCode = await Effect.runPromise(program).then(
  () => 0,
  () => 1
)
releaseLock()
process.exit(exitCode)
