#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E runner wrapper — holds a macOS power assertion for the whole run.
 *
 * WHY THIS EXISTS
 * ---------------
 * A host that sleeps in the middle of a sweep stalls every running test, and a
 * sleep LONGER than 15 minutes also breaks MinIO's SigV4 clock window: the
 * blocking `s3ValidateBucket` pre-flight then makes every test server refuse
 * to boot. The run holds a power assertion so that neither happens.
 *
 * WHAT IT CAN AND CANNOT PREVENT
 * -----------------------------------------------------
 * `-i`/`-s` prevent 'Idle Sleep', and with it 'Maintenance Sleep', which is
 * the system returning to sleep FROM a DarkWake. A 'Dark Wake Thermal
 * Emergency' is NOT preventable by any power assertion: macOS forces it
 * regardless, and a thermally saturated AWAKE run can trip one. If a
 * caffeinated run still shows a thermal sleep in `pmset -g log`, that — and
 * only that — is the trigger to measure `workers: 4` locally. See the
 * `workers` comment in playwright.config.ts.
 *
 * `-s` (PreventSystemSleep) is valid only on AC power.
 *
 * `-u` and `-m` SELF-RELEASE after ~5 s even when a utility is given, contrary
 * to the man page's "Timeout value is not used when an utility is invoked".
 * Measured with `pmset -g assertions`: UserIsActive and PreventDiskIdle both
 * report `Timeout will fire in 4 secs Action=TimeoutActionRelease`, while
 * PreventUserIdleSystemSleep / PreventUserIdleDisplaySleep / PreventSystemSleep
 * carry no timeout. So a `pmset -g assertions` snapshot taken more than ~5 s
 * into a run shows THREE caffeinate lines, not five. That is correct
 * behaviour, not a broken wrapper.
 *
 * EXEC-UNDER, NOT `-w`
 * --------------------
 * `man caffeinate`: "-w ... is ignored when used with utility option", so the
 * two forms are mutually exclusive. Exec-under wins because caffeinate
 * propagates the child's exit status exactly — measured:
 * `caffeinate -dimsu /usr/bin/false` -> 1, `... /bin/sh -c 'exit 42'` -> 42.
 *
 * EXIT CODES ARE THE WHOLE POINT
 * ------------------------------
 * A wrapper that rounds a failure to 0 is worse than no wrapper. The child's
 * code is propagated verbatim, and a signal-terminated child exits 128+signum
 * rather than 0 so `^C` can never read as success.
 *
 * RUNTIME
 * -------
 * This script runs under Bun and spawns the Playwright CLI UNDER BUN TOO, as
 * `bun --bun <cli> test`. Both halves of that spelling are load-bearing:
 *
 *   - `node_modules/.bin/playwright` symlinks to `@playwright/test/cli.js`,
 *     whose shebang is `#!/usr/bin/env node`. Executing that path directly —
 *     or through `bunx` — therefore hands off to NODE. Naming the Bun binary
 *     explicitly is the only thing that puts the runner on Bun.
 *   - `--bun` stops Bun re-honouring that shebang for the child.
 *
 * The Bun binary is `process.execPath` — the interpreter already running this
 * file — rather than a PATH lookup, for the same reason the Playwright CLI is
 * resolved by absolute path below: it makes the runtime a property of THIS
 * process instead of of whoever invoked us.
 *
 * Why Bun and not Node: ADR-028.
 *
 * `scripts/quality/check-e2e-ran.ts` is the guard. It reads the JSON report and
 * fails when the executed count falls below a floor, which is what keeps any
 * future silent no-op — Bun's, or a bad `--grep`'s — loud.
 */

import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Effect from 'effect/Effect'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { e2eDatabaseRefusal } from '../lib/e2e-database'
import { domainCommandDirsOf, listSpecCorpus } from '../lib/e2e-selection'
import { holdWorktreeE2eLock } from '../lib/e2e-worktree-lock'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import {
  isLaneChangeRefusal,
  readLaneChange,
  suggestBase,
  suggestTouchedDomains,
} from '../lib/lane-gates'
import { holdMachineLock } from '../lib/quality-lock'
import { domainBinaryRefusal } from './e2e-binary-gate'
import {
  DOMAIN_REGRESSION_CAP,
  grepValue,
  normalizeDomain,
  parseDomainRequest,
  planDomainRun,
  summarizeDomain,
  unquote,
} from './e2e-domain'
import type { MachineLockLabels } from '../lib/quality-lock'

/** Absolute path to macOS's power-assertion tool. */
export const CAFFEINATE_BIN = '/usr/bin/caffeinate'

/**
 * `-d` display, `-i` idle system, `-m` disk idle, `-s` system (AC only),
 * `-u` user-is-active. `-m` and `-u` self-release after ~5 s (see header); the
 * durable three are `-d`, `-i`, `-s`.
 */
export const CAFFEINATE_FLAGS: readonly string[] = ['-dimsu']

/**
 * Forces Bun to run the child itself instead of re-honouring its
 * `#!/usr/bin/env node` shebang. Without it the Playwright CLI hands off to
 * Node and the runtime switch silently does not happen.
 */
export const BUN_FLAGS: readonly string[] = ['--bun']

export interface BuildCommandInput {
  /** `process.platform` of the host. */
  readonly platform: string
  /** Whether the run is on CI. CI hosts do not sleep and have no caffeinate. */
  readonly isCI: boolean
  /** Whether `caffeinate` is present on this host. */
  readonly hasCaffeinate: boolean
  /** Absolute path to the Bun binary that will execute the CLI. */
  readonly bunBin: string
  /** Absolute path to the Playwright CLI shim. */
  readonly playwrightBin: string
  /** Arguments forwarded verbatim to `playwright test`. */
  readonly args: readonly string[]
}

/**
 * Build the argv to spawn.
 *
 * darwin + not CI + caffeinate present -> wrapped. Everything else -> the bare
 * Playwright command. A missing `caffeinate` degrades to an unprotected run
 * rather than a hard failure: refusing to run tests because a power tool is
 * absent is strictly worse than running them unprotected.
 *
 * The Playwright CLI is always addressed as `<bun> --bun <cli> test`, never as
 * the bare CLI path — see the RUNTIME note in the header for why the shebang
 * makes the bare form a Node run.
 */
export function buildCommand(input: BuildCommandInput): string[] {
  const base = [input.bunBin, ...BUN_FLAGS, input.playwrightBin, 'test', ...input.args]
  if (input.platform !== 'darwin' || input.isCI || !input.hasCaffeinate) return base
  return [CAFFEINATE_BIN, ...CAFFEINATE_FLAGS, ...base]
}

/**
 * Strip one leading `--`.
 *
 * `bun run <script> -- <args>` is the documented invocation (CLAUDE.md's
 * "Essential Commands" spells `bun test:e2e -- <file>`), and whether Bun
 * forwards the separator itself is a version detail we should not depend on.
 * Only a LEADING separator is removed. A `--` left anywhere else is refused by
 * {@link separatorRefusal}: Playwright would read every argument after it as a
 * positional file filter, so `--grep` and `--list` would silently stop being
 * options.
 *
 * Call it on arguments `--wait` has ALREADY been taken out of — see
 * {@link parseRunArgs}. Run first, it cannot see a separator that `--wait`
 * hides from position 0.
 */
export function normalizeArgs(argv: readonly string[]): string[] {
  return argv[0] === '--' ? argv.slice(1) : [...argv]
}

/**
 * The wrapper's view of its own argv: `--wait` out first, THEN the leading
 * separator stripped.
 *
 * The order is the whole point. Bun drops the separator in
 * `bun test:e2e -- <args>` but forwards it verbatim when a flag precedes it,
 * so `bun test:e2e --wait -- --grep X specs/a` reaches this script as
 * `['--wait', '--', '--grep', 'X', 'specs/a']`. Stripping the separator before
 * removing `--wait` would leave `['--', '--grep', 'X', 'specs/a']`: Playwright
 * would take `--grep` and `X` as file filters, and run the whole suite.
 */
export function parseRunArgs(argv: readonly string[]): {
  readonly wait: boolean
  readonly args: readonly string[]
} {
  const { wait, args } = extractWaitFlag(argv)
  return { wait, args: normalizeArgs(args) }
}

/** The argument separator, which must never reach Playwright. */
export const ARG_SEPARATOR = '--'

/**
 * Why these Playwright-bound arguments may not run, or `undefined` when they
 * may. Refuses any `--` still present after {@link parseRunArgs} and the
 * `--domain` expansion: past it Playwright treats options as file filters,
 * which defeats both the options and the scope guard reading them.
 */
export function separatorRefusal(args: readonly string[]): string | undefined {
  const index = args.indexOf(ARG_SEPARATOR)
  if (index === -1) return undefined
  return (
    `e2e-run: refusing a stray "${ARG_SEPARATOR}" at argument ${index + 1} of ` +
    `${JSON.stringify(args)}.\n` +
    '  Playwright would read every argument after it as a file filter, so options such as\n' +
    '  --grep and --list would be ignored. Pass one leading "--" at most:\n' +
    '    bun test:e2e -- <spec file> --grep <ID> [--wait]'
  )
}

/**
 * SCOPE — the E2E suite is run by DOMAIN, never whole (`.claude/rules/e2e-scope.md`)
 * ------------------------------------------------------------------------------
 * The `@regression` tier is ~1,000 spec files. Running all of it to check one
 * change burns an hour of a shared machine on specs the change cannot reach, so
 * the rule is: iterate on one file, finish on the touched
 * domain(s), and leave the full suite to `release-manager`, once per cut.
 *
 * This wrapper enforces the half of that rule a wrapper can see:
 *
 *   - `--domain <dir>` (the `test:e2e:domain` script) expands to
 *     `specs/<dir> --grep=@regression`, and REFUSES a directory holding more than
 *     {@link DOMAIN_REGRESSION_CAP} `@regression` files, listing its
 *     subdirectories instead — `specs/pages` alone is ~340 files.
 *   - A run naming no `specs/` path is the whole suite, and is refused with exit
 *     {@link GUARD_EXIT_CODE} unless `SOVRIUM_FULL_REGRESSION=1` is set — the
 *     release-manager's path. `@packaging`, `@perf`, `--ui`, `--list` and
 *     `--help` are exempt: none of them sweeps the regression tier (`@perf`
 *     still takes the lock, see {@link isPerfRun}).
 *   - A `--` that survives the leading-separator strip is refused with the same
 *     exit code ({@link separatorRefusal}): past it Playwright reads options as
 *     file filters, so a misordered `--wait` would run the whole suite.
 *   - A SWEEP outside `--domain` is refused with the same exit code
 *     ({@link sweepRefusal}): a `specs/` positional that is not a spec FILE (a
 *     directory, or any prefix Playwright reads as a regular expression), or
 *     more spec files than {@link DOMAIN_REGRESSION_CAP}. Only `--domain`
 *     applies the lock and the cap. Refusing (rather than locking and capping
 *     here too) keeps ONE door for a sweep: the contract reads "`test:e2e` runs
 *     files, `test:e2e:domain` runs directories", and the cap, the lock and the
 *     `@regression` grep live in one place. The refusal names the
 *     `test:e2e:domain` commands to run instead.
 *
 * CI does NOT go through this wrapper (`.github/workflows/ci.yml` calls the
 * Playwright CLI directly), so the guard cannot break a CI run. That also means
 * the guard is bypassable by calling Playwright directly — which the rule
 * forbids in prose, because no wrapper can stop it.
 */

/** Environment variable that authorises a whole-suite run (release-manager only). */
export const FULL_SUITE_ENV = 'SOVRIUM_FULL_REGRESSION'

/** Exit code of every scope refusal — distinct from a red suite (1). */
export const GUARD_EXIT_CODE = 2

/** A positional that names a spec path: `specs/<something>` or a `*.spec.ts` file. */
const SPEC_TARGET = /(?:^|[/\\])specs[/\\].+|\.spec\.ts(?::\d+)*$/

/** Flags under which a path-less invocation sweeps nothing. */
const EXEMPT_FLAGS: ReadonlySet<string> = new Set(['--ui', '--list', '--help', '-h'])

/**
 * THE `@perf` TIER — exempt from the path guard, never from the lock.
 *
 * The performance check (`bun run perf:check`, `specs/perf/`, the Playwright
 * project `perf`) is its own tier: three `*.perf.ts` files that measure a server, not
 * a sweep of the regression suite, so a path-less `--grep=@perf` and the
 * `specs/perf` directory are not refused as the whole suite or as a sweep.
 * But unlike `@packaging` it ALWAYS takes the machine-wide lock, a single
 * file included: a measurement taken while a quality run or a sweep loads the
 * machine measures that run, and every count after load drifts with it.
 */
export const PERF_TAG = '@perf'

/** Whether this run is the `@perf` tier: its tag, its project, or a target under `specs/perf/`. */
export function isPerfRun(args: readonly string[]): boolean {
  return (
    grepValue(args) === PERF_TAG ||
    args.includes('--project=perf') ||
    specTargets(args).some((target) => /(?:^|[/\\])specs[/\\]perf(?:[/\\]|$)/.test(target))
  )
}

/** Whether any positional argument targets a spec path rather than the whole tree. */
export function hasSpecTarget(args: readonly string[]): boolean {
  return specTargets(args).length > 0
}

/** The positional arguments that name a spec path (a file, a directory or a prefix). */
export function specTargets(args: readonly string[]): readonly string[] {
  return args.filter((arg) => !arg.startsWith('-') && SPEC_TARGET.test(arg))
}

/** A spec FILE filter, optionally with `:line[:column]`. Anything else is a sweep. */
const FILE_TARGET = /\.spec\.ts(?::\d+)*$/

/**
 * Whether the spec positionals select a sweep rather than files: any target
 * that is not a spec file (Playwright reads a positional as a regular
 * expression over each file's absolute path, so `specs/pages` and `specs/pag`
 * both select every file below `specs/pages/`), or more spec files than
 * {@link DOMAIN_REGRESSION_CAP}.
 */
export function isSweep(args: readonly string[]): boolean {
  const targets = specTargets(args)
  return (
    targets.some((target) => !FILE_TARGET.test(target)) || targets.length > DOMAIN_REGRESSION_CAP
  )
}

/** `./specs/tables/views/` or `/abs/specs/tables/x.spec.ts:4` -> its `specs/...` form. */
const specsRelative = (target: string): string | undefined => {
  const match = /(?:^|[/\\])(specs[/\\].*)$/.exec(target.replace(/:\d+(?::\d+)*$/, ''))
  return match?.[1]?.replace(/\\/g, '/')
}

/** The `test:e2e:domain` directories that cover a sweep's targets, as the refusal names them. */
export function sweepDomains(args: readonly string[]): readonly string[] {
  const relative = specTargets(args)
    .map(specsRelative)
    .filter((path): path is string => path !== undefined)
  const directories = relative
    .filter((path) => !FILE_TARGET.test(path))
    .map((path) => normalizeDomain(path))
    .filter((domain): domain is string => domain !== undefined)
  const files = domainCommandDirsOf(relative.filter((path) => FILE_TARGET.test(path)))
  return [...new Set([...directories, ...files])].sort()
}

/**
 * Why this sweep may not run through `bun test:e2e`, or `undefined` when it
 * may. Never applied to a `--domain` run, whose expanded arguments are the
 * sanctioned sweep. Exempt: the full-suite authorisation, `--list`, `--help`,
 * `--ui` and `@packaging`, as for {@link fullSuiteRefusal}.
 */
export function sweepRefusal(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): string | undefined {
  if (env[FULL_SUITE_ENV] === '1') return undefined
  if (args.some((arg) => EXEMPT_FLAGS.has(arg))) return undefined
  if (grepValue(args) === '@packaging') return undefined
  if (isPerfRun(args)) return undefined
  if (!isSweep(args)) return undefined
  const domains = sweepDomains(args)
  const commands =
    domains.length > 0
      ? domains.map((domain) => `    bun test:e2e:domain ${domain} --wait`)
      : ['    bun test:e2e:domain <dir> --wait']
  const targets = specTargets(args)
  const what = targets.some((target) => !FILE_TARGET.test(target))
    ? 'names a directory (or a path prefix), which is a sweep'
    : `names ${targets.length} spec files, over the ${DOMAIN_REGRESSION_CAP}-file cap`
  return [
    `e2e-run: refusing: this run ${what}.`,
    '  `bun test:e2e` runs spec FILES; a sweep goes through `bun test:e2e:domain`,',
    '  which applies the file cap and takes the machine-wide lock. Run instead:',
    ...commands,
    '  (a directory over the cap is refused there with its subdirectories listed)',
    SCOPE_HELP,
  ].join('\n')
}

const SCOPE_HELP = [
  '  While iterating:          bun test:e2e -- <spec file> --grep <ID>',
  '  At the end of a change:   bun test:e2e:domain <dir> -- --wait   (once per touched domain)',
  '  A lane under a router runs no domain sweep: .claude/rules/parallel-gates.md',
  `  The full suite (release-manager ONLY): ${FULL_SUITE_ENV}=1 bun test:e2e:regression`,
  '  Rule: .claude/rules/e2e-scope.md',
].join('\n')

/**
 * Why this invocation may not run, or `undefined` when it may.
 *
 * Refuses exactly one shape: no `specs/` path, no exempt flag, no `@packaging`
 * grep, and no `SOVRIUM_FULL_REGRESSION=1`. That shape is the whole suite
 * (`--grep=@spec` and `--grep=@regression` included — each is hundreds of files).
 */
export function fullSuiteRefusal(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): string | undefined {
  if (env[FULL_SUITE_ENV] === '1') return undefined
  if (hasSpecTarget(args)) return undefined
  if (args.some((arg) => EXEMPT_FLAGS.has(arg))) return undefined
  if (grepValue(args) === '@packaging') return undefined
  if (isPerfRun(args)) return undefined
  return (
    'e2e-run: refusing to run the whole E2E suite — no specs/ path was given.\n' +
    `${SCOPE_HELP}\n` +
    'Calling Playwright directly to get around this is forbidden by the same rule.'
  )
}

/**
 * THE HEAVY-GATE LOCK — one sweep at a time, machine-wide, shared with quality
 * ------------------------------------------------------------------------
 * A domain sweep and a full `@regression` run load the machine as a quality
 * run does, and boot test servers on the same fixed helper ports. So both take
 * the machine-wide lock `bun run quality` holds (`scripts/lib/quality-lock.ts`,
 * which says why it is ONE lock and not two): a second heavy run refuses with
 * exit 1 and names the holder, and `--wait` queues it instead: the oldest
 * waiter polls every 5 s, the others every 30 s. A stale lock (dead holder
 * pid) is broken with a warning. A sweep through `bun test:e2e` (a directory
 * or more files than the cap) is refused unless authorised, and holds the lock
 * when it runs.
 *
 * Iterating stays OUTSIDE the lock: one file, a `--grep`, `--list`, `--help`
 * and `--ui` are cheap, and a lane in the middle of a change must never wait an
 * hour behind a peer's sweep to run one spec. `@packaging` is outside too: it
 * is its own small tier, not a sweep of the regression suite. `@perf` is the
 * one tier that is NEVER outside, a single file included: it measures the
 * machine, so it must have it to itself ({@link isPerfRun}).
 *
 * `--wait` is the WRAPPER's flag, consumed here and never forwarded:
 * Playwright has no such option and would refuse it. It may sit anywhere,
 * including before or after the `--` (`bun test:e2e --wait -- <file>`,
 * `bun test:e2e:domain tables -- --wait`): {@link parseRunArgs} takes it out
 * before the separator is stripped. The rule
 * for when to use it, and for who runs sweeps at all when lanes run in
 * parallel, is `.claude/rules/parallel-gates.md`.
 */

/** The wrapper's own queueing flag. */
export const WAIT_FLAG = '--wait'

/** Split `--wait` out of the arguments, wherever it sits. */
export function extractWaitFlag(args: readonly string[]): {
  readonly wait: boolean
  readonly args: readonly string[]
} {
  const rest = args.filter((arg) => arg !== WAIT_FLAG)
  return { wait: rest.length !== args.length, args: rest }
}

/**
 * The holder command a run takes the lock under, or `undefined` when it runs
 * outside the lock. `domain` is the parsed `--domain` directory, when there is
 * one; `args` are the arguments as Playwright will receive them.
 */
export function heavyLockCommand(input: {
  readonly domain: string | undefined
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string | undefined>>
}): string | undefined {
  if (input.args.some((arg) => EXEMPT_FLAGS.has(arg))) return undefined
  if (input.domain !== undefined) return `bun test:e2e:domain ${input.domain}`
  if (isPerfRun(input.args)) return 'bun run perf:check (@perf)'
  if (grepValue(input.args) === '@packaging') return undefined
  // A sweep through `bun test:e2e` is refused before it gets here unless the
  // full-suite authorisation is set; if one runs, it holds the lock like any sweep.
  if (hasSpecTarget(input.args)) {
    return isSweep(input.args) ? `bun test:e2e ${specTargets(input.args).join(' ')}` : undefined
  }
  if (input.env[FULL_SUITE_ENV] !== '1') return undefined
  return `${FULL_SUITE_ENV}=1 bun test:e2e (full suite)`
}

/** What the wrapper prints about the shared lock. */
export const e2eLockLabels = (command: string): MachineLockLabels => ({
  tag: 'e2e-run',
  command,
  heldBy: 'Another heavy gate holds the machine-wide lock',
  waitingFor: 'the machine-wide heavy-gate lock',
  staleLabel: 'heavy-gate lock',
  runNoun: 'a quality run or an E2E sweep',
})

/**
 * SNAPSHOTS — baselines are minted on the Linux runner, never on a laptop
 * ----------------------------------------------------------------------
 * The canonical baseline set is `*-chromium-linux.*`, produced only by
 * `.github/workflows/update-snapshots.yml` (dispatched by the release-manager,
 * `--workers=1`). A snapshot update run here on macOS would mint a `-darwin` set
 * that CI never reads and nobody keeps in sync, so this wrapper refuses one off
 * Linux: any `--update-snapshots` / `-u` flag (bare, `=mode` or `<space> mode`,
 * except the explicit `none`) or `UPDATE_SNAPSHOTS=true`. `.gitignore` drops a
 * stray `-darwin` file as the second line of defence. CI calls Playwright
 * directly and never passes through here.
 */
const UPDATE_FLAG = /^(?:--update-snapshots|-u)(?:=(.*))?$/

/** True when the arguments or environment ask Playwright to write baselines. */
export function requestsSnapshotUpdate(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): boolean {
  if (env['UPDATE_SNAPSHOTS'] === 'true') return true
  return args.some((arg, index) => {
    const match = UPDATE_FLAG.exec(arg)
    if (!match) return false
    const next = args[index + 1]
    const mode = match[1] ?? (next !== undefined && !next.startsWith('-') ? next : undefined)
    return unquote(mode ?? '') !== 'none'
  })
}

/** Why this snapshot update may not run on this platform, or `undefined`. */
export function snapshotUpdateRefusal(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  platform: string
): string | undefined {
  if (platform === 'linux' || !requestsSnapshotUpdate(args, env)) return undefined
  return (
    `e2e-run: refusing to write snapshot baselines on ${platform}.\n` +
    '  The canonical set (*-chromium-linux.*) is minted only by the Linux runner:\n' +
    '  the release-manager dispatches .github/workflows/update-snapshots.yml on a\n' +
    '  pushed branch. To ASSERT locally, run with SOVRIUM_SNAPSHOTS=1 and no update\n' +
    '  flag (a missing -darwin baseline then fails, and nothing is written).\n' +
    '  Contract: docs/architecture/testing-strategy/19-per-platform-snapshots.md'
  )
}

export interface ChildOutcome {
  readonly code: number | null
  readonly signal: NodeJS.Signals | string | null
}

/**
 * Signal name to number, as a real lookup rather than a cast.
 *
 * `constants.signals` is a typed object, so indexing it with a name that came
 * from a child process needs a widening — and the previous spelling widened it
 * through `as unknown as Record<string, number | undefined>`, which is a cast
 * that would also have accepted an object of the wrong shape entirely.
 * `Object.entries` gives the same lookup with the types intact.
 */
const SIGNAL_NUMBERS: ReadonlyMap<string, number> = new Map(
  Object.entries(constants.signals).flatMap(([name, value]) =>
    typeof value === 'number' ? ([[name, value]] as const) : []
  )
)

/**
 * Map a child outcome to this process's exit code.
 *
 * A normal exit propagates verbatim, including 0. A signal maps to the shell
 * convention 128+signum so an interrupted run is never mistaken for a pass.
 * An outcome with neither (spawn failure) is 1.
 */
export function exitCodeFor(outcome: ChildOutcome): number {
  if (typeof outcome.code === 'number') return outcome.code
  if (outcome.signal) return 128 + (SIGNAL_NUMBERS.get(outcome.signal) ?? 15)
  return 1
}

/** Repo root, derived from this file's location (`<root>/scripts/e2e-run.ts`). */
export function repoRoot(): string {
  return dirname(dirname(dirname(fileURLToPath(import.meta.url))))
}

/**
 * One line saying what the spawned test servers will run, printed before the
 * sweep so a run's speed (and its failures) can be read against it.
 *
 * Mirrors `specs/fixtures/spawn-sovrium.ts`, which owns the decision: the
 * compiled binary when `SOVRIUM_E2E_BINARY` is set (relative values resolve
 * against the repository root), otherwise source. It does NOT verify the
 * binary — `specs/global-setup.ts` does, once, and stops a stale run with the
 * rebuild command — so this line costs nothing. A file pinned with
 * `test.use({ serverRuntime: 'source' })` runs source whatever this says.
 */
export function describeServerRuntime(env: NodeJS.ProcessEnv, root: string): string {
  const raw = env.SOVRIUM_E2E_BINARY?.trim()
  if (raw === undefined || raw === '') {
    return 'e2e-run: spawned servers run from source (bun run src/cli/index.ts)'
  }
  const binary = isAbsolute(raw) ? raw : resolve(root, raw)
  return `e2e-run: spawned servers run the compiled binary ${binary} (SOVRIUM_E2E_BINARY; global setup checks its freshness and has it compile the shared stylesheet)`
}

export function playwrightBinPath(root: string = repoRoot()): string {
  return join(root, 'node_modules', '.bin', 'playwright')
}

/**
 * The wall-clock ceiling on the whole sweep.
 *
 * SC2 says every child gets a deadline, and this child is the longest-lived one
 * in the repository: a full `@regression` sweep is ~30 min healthy and was
 * measured at 1.5 h on the night the host slept five times. So the number has to
 * be far enough above a legitimate slow run that it never truncates one, while
 * still bounding a genuinely wedged Playwright — a run that has produced nothing
 * for four hours is not going to finish.
 *
 * Overridable because the ceiling belongs to the MACHINE, not to the code: a
 * slower runner, or a deliberate full-suite sweep on a contended host, is the
 * caller's business and should not require an edit here.
 */
const DEFAULT_TIMEOUT_MS = 4 * 60 * 60 * 1000

const timeoutMs = (): number => {
  const raw = process.env['E2E_RUN_TIMEOUT_MS']
  if (raw === undefined) return DEFAULT_TIMEOUT_MS
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS
}

/**
 * Resolve the command, or the exit code to die with.
 *
 * Split out of the program so the pre-flight stays plain TS (SC1) and so the
 * Effect half has exactly one shape: spawn, wait, exit.
 * Apply the scope rule: expand `--domain`, then refuse a whole-suite run.
 * Runs BEFORE the Playwright lookup, so a refusal never needs `node_modules`.
 */
const resolveScopedArgs = (
  rawArgs: readonly string[]
):
  | { readonly args: readonly string[]; readonly lockCommand: string | undefined }
  | { readonly exitCode: number } => {
  const request = parseDomainRequest(rawArgs)
  if (request.kind === 'error') {
    printStderr(request.message)
    return { exitCode: GUARD_EXIT_CODE }
  }
  const expanded =
    request.kind === 'domain'
      ? planDomainRun(
          request.domain,
          request.rest,
          summarizeDomain(join(repoRoot(), 'specs'), request.domain)
        )
      : ({ kind: 'run', args: rawArgs, banner: '' } as const)
  if (expanded.kind === 'refuse') {
    printStderr(expanded.message)
    return { exitCode: GUARD_EXIT_CODE }
  }
  const refusal =
    separatorRefusal(expanded.args) ??
    e2eDatabaseRefusal(expanded.args, process.env) ??
    fullSuiteRefusal(expanded.args, process.env) ??
    (request.kind === 'domain' ? undefined : sweepRefusal(expanded.args, process.env)) ??
    snapshotUpdateRefusal(expanded.args, process.env, process.platform) ??
    (request.kind === 'domain' ? domainBinaryRefusal(repoRoot(), request, process.env) : undefined)
  if (refusal !== undefined) {
    printStderr(refusal)
    return { exitCode: GUARD_EXIT_CODE }
  }
  if (expanded.banner !== '') printStderr(expanded.banner)
  printStderr(describeServerRuntime(process.env, repoRoot()))
  return {
    args: expanded.args,
    lockCommand: heavyLockCommand({
      domain: request.kind === 'domain' ? request.domain : undefined,
      args: expanded.args,
      env: process.env,
    }),
  }
}

/** A resolved run: the argv to spawn, and the lock it must hold first, if any. */
interface ResolvedRun {
  readonly argv: readonly string[]
  readonly lockCommand: string | undefined
  readonly wait: boolean
}

const resolveCommand = (): ResolvedRun | { readonly exitCode: number } => {
  const { wait, args: rawArgs } = parseRunArgs(process.argv.slice(2))
  const scoped = resolveScopedArgs(rawArgs)
  if ('exitCode' in scoped) return scoped
  const { args, lockCommand } = scoped
  const bin = playwrightBinPath()

  if (!existsSync(bin)) {
    printStderr(`e2e-run: Playwright CLI not found at ${bin}. Run \`bun install\` first.`)
    return { exitCode: 1 }
  }

  const platform = process.platform as string
  const isCI = Boolean(process.env.CI)
  const hasCaffeinate = existsSync(CAFFEINATE_BIN)

  if (platform === 'darwin' && !isCI && !hasCaffeinate) {
    printStderr(
      `e2e-run: ${CAFFEINATE_BIN} not found — running WITHOUT a power assertion. ` +
        `A host sleep during this run will freeze every worker; check ` +
        `\`pmset -g log\` before trusting any failure.`
    )
  }

  // `process.execPath` is the Bun binary running THIS file (the shebang is
  // `#!/usr/bin/env bun`), so the child inherits the same runtime by identity
  // rather than by a PATH lookup that a caller could have shadowed.
  const argv = buildCommand({
    platform,
    isCI,
    hasCaffeinate,
    bunBin: process.execPath,
    playwrightBin: bin,
    args,
  })
  return argv[0] === undefined ? { exitCode: 1 } : { argv, lockCommand, wait }
}

/**
 * Run the sweep and return the code to exit with.
 *
 * Three properties this shape buys over `spawnSync`, all of them about what
 * happens when the run does NOT finish normally:
 *
 *   - **The child is bound to a scope.** `CommandService` acquires it with
 *     `Effect.acquireRelease`, so a deadline, an interrupt or a failure all run
 *     the same SIGTERM-then-SIGKILL terminator. `spawnSync` has no deadline,
 *     and an abandoned Playwright keeps its workers, its browsers and its test
 *     servers — which is the leak `kill-zombie-processes.ts` exists to clean up
 *     after.
 *   - **`inherit` keeps the live output.** Playwright's progress IS the user
 *     experience here; capturing it would buffer half an hour of silence.
 *   - **The exit code still rules.** `throwOnError: false` because a red suite
 *     is a legitimate outcome this wrapper must PROPAGATE, not a command
 *     failure it should raise. A wrapper that rounds a failure to 0 is worse
 *     than no wrapper.
 */
const runSweep = (argv: readonly string[]): Effect.Effect<number> =>
  spawn(argv, { inherit: true, throwOnError: false, timeout: timeoutMs() }).pipe(
    Effect.map((result) => exitCodeFor({ code: result.exitCode, signal: result.signal })),
    Effect.catch((error) => {
      const detail =
        error._tag === 'CommandTimeoutError'
          ? `timed out after ${error.timeoutMs} ms — the child was terminated. ` +
            'Raise E2E_RUN_TIMEOUT_MS if this run is legitimately that long.'
          : `failed to spawn: ${String(error.cause ?? error._tag)}`
      printStderr(`e2e-run: ${argv[0] ?? '<no command>'} ${detail}`)
      return Effect.succeed(1)
    }),
    Effect.provide(CommandServiceLive)
  )

/**
 * Take this worktree's E2E lock, the heavy-gate lock too for a sweep, then run.
 * `holdMachineLock` exits 1 itself when the lock is held without `--wait`, and
 * releases on every exit path, signals included.
 */
const runResolved = async (resolved: ResolvedRun): Promise<number> => {
  if (!holdWorktreeE2eLock(repoRoot(), resolved.argv, process.argv.slice(2), printStderr)) return 1
  const release =
    resolved.lockCommand === undefined
      ? () => undefined
      : await holdMachineLock({
          wait: resolved.wait,
          cwd: repoRoot(),
          labels: e2eLockLabels(resolved.lockCommand),
        })
  const code = await Effect.runPromise(runSweep(resolved.argv))
  release()
  return code
}

/**
 * `bun test:e2e:domain --suggest [--base <branch>]` — print the `specs/`
 * directories the current change maps to, in `e2e-scope.md` form, and run
 * nothing. It takes no lock and boots no server: it reads git and the Smart E2E
 * rule table (`scripts/lib/e2e-selection.ts`) only. The change is measured
 * against the merge base with `--base`, or with the nearest of `main` and the
 * `chore/integrate-*` branches, as `bun run gates:lane` measures it.
 */
export const SUGGEST_FLAG = '--suggest'

const runSuggest = async (argv: readonly string[]): Promise<number> => {
  const parsed = suggestBase(argv)
  if ('error' in parsed) {
    printStderr(parsed.error)
    return GUARD_EXIT_CODE
  }
  const change = await Effect.runPromise(
    readLaneChange(repoRoot(), parsed.base).pipe(Effect.provide(CommandServiceLive))
  )
  if (isLaneChangeRefusal(change)) {
    printStderr(`e2e-run: ${change.refusal}`)
    return GUARD_EXIT_CODE
  }
  const suggestion = suggestTouchedDomains(change.files, listSpecCorpus())
  printStderr(
    `e2e-run: ${change.files.length} changed file(s) against ${change.base}; nothing was run.`
  )
  for (const file of suggestion.fullSuite.slice(0, 8)) {
    printStderr(`  reaches past any one spec tier: ${file.file} [${file.cls}: ${file.reason}]`)
  }
  for (const domain of suggestion.domains) printStderr(`  bun test:e2e:domain ${domain} --wait`)
  // The one line a lane copies into its report goes to stdout, alone.
  printLine(suggestion.line)
  return 0
}

if (import.meta.main && process.argv.includes(SUGGEST_FLAG)) {
  process.exit(await runSuggest(process.argv.slice(2)))
}

if (import.meta.main) {
  const resolved = resolveCommand()
  process.exit('exitCode' in resolved ? resolved.exitCode : await runResolved(resolved))
}
