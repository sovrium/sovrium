#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reap this WORKTREE's leaked Bun processes and compiled Sovrium servers — and
 * nothing else.
 *
 * ## Why never by name
 *
 * A machine-wide command such as:
 *
 *     pkill -9 bun
 *
 * kills EVERY Bun process owned by the user, in every worktree: live `bun test`
 * runs, a `check-drift.ts`, a `bun run quality`, a `sovrium start --watch`
 * preview server. Those deaths surface as exit 137 with no diagnostic, so the
 * damage reads as a flaky test.
 *
 * It would also kill ITSELF: this script is a Bun process.
 *
 * ## The rule
 *
 * Enumerate candidates, resolve each one's CURRENT WORKING DIRECTORY, keep only
 * those whose cwd lies inside this worktree's root
 * (`git rev-parse --show-toplevel`), and kill BY PID. `--all` is the
 * machine-wide behaviour, as an explicit, typed-out opt-in.
 *
 * ## Fail-SAFE, not fail-closed — deliberately the inverse of a drift gate
 *
 * A drift check that cannot decide must FAIL, because a green gate that never
 * ran is a lie. A killer that cannot decide must SKIP, because acting on a
 * wrong guess destroys another agent's work while missing one leaves a stray
 * process. So every ambiguity — an unresolvable cwd, a process that vanished
 * mid-sweep, a platform with no cwd probe — leaves the process ALIVE, and says
 * so in the report rather than silently.
 *
 * ## Docker containers are deliberately NOT reaped by default
 *
 * A container carries no worktree identity: `specs/ci/setup-shared-containers.ts`
 * creates containers that concurrent runs REUSE on purpose, so "is this one
 * mine?" is undecidable from outside. Stopping them is the same defect as
 * `pkill -9 bun`, one layer down. The reap therefore sits behind `--all` too,
 * and a default run PRINTS that it skipped rather than dropping it silently.
 *
 * ## Usage
 *
 *     bun run test:cleanup                 # this worktree, kill
 *     bun run test:cleanup -- --dry-run    # this worktree, list only
 *     bun run test:cleanup -- --all        # EVERY bun process + docker reap
 *
 * Contract: `selectVictims()` is the pure decision function, unit-tested in the
 * sibling `.test.ts` against injected candidates — no filesystem, no
 * subprocess, no `mock.module()`.
 */

import { resolve, sep } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { isSovriumProcessCommand, sovriumBinaryPaths } from '../lib/worktree-scoped-kill'

// =============================================================================
// Types
// =============================================================================

/** One enumerated process, with its cwd already resolved (or `null` if not). */
export interface ProcessCandidate {
  readonly pid: number
  readonly ppid: number
  /** Full command line, for reporting. */
  readonly command: string
  /** Resolved cwd, or `null` when the probe could not answer. */
  readonly cwd: string | null
}

/** Everything the decision needs that is not a candidate. */
export interface Scope {
  /** Absolute worktree root — `git rev-parse --show-toplevel`. */
  readonly root: string
  /** This process and every ancestor of it, which must never be killed. */
  readonly protectedPids: ReadonlySet<number>
  /** `--all`: ignore the worktree filter entirely. */
  readonly all: boolean
}

export type SkipReason =
  'self-or-ancestor' | 'foreign-worktree' | 'unresolved-cwd' | 'is-this-script'

export type Decision =
  | { readonly kind: 'kill'; readonly candidate: ProcessCandidate }
  | { readonly kind: 'skip'; readonly candidate: ProcessCandidate; readonly reason: SkipReason }

// =============================================================================
// Pure core
// =============================================================================

/**
 * Is `child` the directory `root`, or below it?
 *
 * The `+ sep` boundary is load-bearing, and is why this is a named function
 * with its own test. A bare `startsWith` makes `/Users/x/sovrium-admin-gates` a
 * child of `/Users/x/sovrium`, so a sweep run from the PRIMARY checkout would
 * kill every sibling worktree whose directory name merely shares that prefix —
 * which, by the repo's own `../sovrium-<slug>` convention, is all of them.
 */
export const isInsideRoot = (child: string, root: string): boolean => {
  const normalisedChild = resolve(child)
  const normalisedRoot = resolve(root)
  return normalisedChild === normalisedRoot || normalisedChild.startsWith(`${normalisedRoot}${sep}`)
}

/** This script's own module path fragment, matched against a command line. */
const SELF_SCRIPT_MARKER = 'kill-zombie-processes'

/**
 * Decide, for every candidate, whether it belongs to this worktree.
 *
 * Order matters: the self/ancestor guards run BEFORE the `--all` short-circuit,
 * so even a machine-wide sweep cannot shoot the sweeper.
 */
export const selectVictims = (
  candidates: readonly ProcessCandidate[],
  scope: Scope
): readonly Decision[] =>
  candidates.map((candidate): Decision => {
    if (scope.protectedPids.has(candidate.pid)) {
      return { kind: 'skip', candidate, reason: 'self-or-ancestor' }
    }
    if (candidate.command.includes(SELF_SCRIPT_MARKER)) {
      return { kind: 'skip', candidate, reason: 'is-this-script' }
    }
    if (scope.all) return { kind: 'kill', candidate }
    if (candidate.cwd === null) {
      return { kind: 'skip', candidate, reason: 'unresolved-cwd' }
    }
    if (!isInsideRoot(candidate.cwd, scope.root)) {
      return { kind: 'skip', candidate, reason: 'foreign-worktree' }
    }
    return { kind: 'kill', candidate }
  })

/**
 * Does this command line look like a Bun process?
 *
 * Anchored at the head of the command line so a path-qualified binary
 * (`/opt/homebrew/bin/bun run x`) matches while an incidental mention
 * (`grep bun`, `vim bun.lock`, a shell wrapper quoting the word) does not.
 */
export const isBunCommand = (command: string): boolean => /^\S*\/?bun(?:\s|$)/.test(command)

/**
 * Is this process a reap CANDIDATE — before the cwd scoping decides?
 *
 * Every Bun process (`isBunCommand`), plus a Sovrium server running as a
 * COMPILED BINARY (`isSovriumProcessCommand`): the E2E harness boots
 * `./sovrium` instead of `bun run src/cli/index.ts` when `SOVRIUM_E2E_BINARY`
 * names one, and a leaked binary server is not a Bun command line, so a
 * Bun-only sweep would leave it holding its port. The binary shape is an exact
 * executable path under this worktree (`sovriumBinaryPaths`), never a
 * basename, so an installed `sovrium` the developer runs is not matched. The
 * union keeps the Bun scope whole rather than narrowing it to Sovrium servers:
 * a leaked `bun test` or Playwright worker is still reaped.
 */
export const isReapCandidate = (command: string, binaryPaths: readonly string[]): boolean =>
  isBunCommand(command) || isSovriumProcessCommand(command, binaryPaths)

/** Parse one `ps -A -o pid=,ppid=,args=` line. Returns `null` for junk lines. */
export const parsePsLine = (
  line: string
): { readonly pid: number; readonly ppid: number; readonly command: string } | null => {
  const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)
  if (!match?.[1] || !match[2] || !match[3]) return null
  return { pid: Number(match[1]), ppid: Number(match[2]), command: match[3].trim() }
}

/**
 * Walk `pid` up its parent chain, collecting every ancestor.
 *
 * A visited set plus a hard bound guards against a cycle or a pid 0/1 loop, so
 * a malformed process table cannot hang the sweep.
 */
export const ancestorsOf = (
  pid: number,
  parents: ReadonlyMap<number, number>
): ReadonlySet<number> => {
  const chain = new Set<number>([pid])
  let current = pid
  while (chain.size < 256) {
    const parent = parents.get(current)
    if (parent === undefined || parent <= 0 || chain.has(parent)) break
    chain.add(parent)
    current = parent
  }
  return chain
}

// =============================================================================
// Reporting (pure)
// =============================================================================

const SKIP_LABEL: Record<SkipReason, string> = {
  'self-or-ancestor': 'this sweep itself',
  'foreign-worktree': 'another worktree',
  'unresolved-cwd': 'cwd unresolvable — left alive on purpose',
  'is-this-script': 'this sweep itself',
}

/** Truncate a command line so the report stays one line per process. */
const brief = (command: string): string =>
  command.length > 96 ? `${command.slice(0, 93)}…` : command

export const formatReport = (
  decisions: readonly Decision[],
  scope: Scope,
  dryRun: boolean
): string => {
  const kills = decisions.filter((d) => d.kind === 'kill')
  const skips = decisions.filter((d) => d.kind === 'skip')
  const lines: string[] = []

  lines.push('Zombie Bun process sweep')
  lines.push(scope.all ? 'Scope: ALL processes (machine-wide, --all)' : `Scope: ${scope.root}`)
  lines.push(`Mode:  ${dryRun ? 'dry run - nothing will be killed' : 'kill'}`)
  lines.push(
    `Found ${decisions.length} Bun process(es): ${kills.length} in scope, ${skips.length} left alone.`
  )
  lines.push('')

  if (kills.length === 0) {
    lines.push('No in-scope Bun processes or Sovrium servers to reap.')
  } else {
    lines.push(dryRun ? 'Would kill:' : 'Killing:')
    for (const d of kills) {
      lines.push(`  ${String(d.candidate.pid).padStart(7)}  ${brief(d.candidate.command)}`)
    }
  }

  if (skips.length > 0) {
    lines.push('')
    lines.push('Left alone:')
    for (const d of skips) {
      if (d.kind !== 'skip') continue
      const where = d.candidate.cwd ?? '(cwd unknown)'
      lines.push(`  ${String(d.candidate.pid).padStart(7)}  ${SKIP_LABEL[d.reason]} - ${where}`)
    }
  }

  return lines.join('\n')
}

// =============================================================================
// IO adapters — the only impure part
// =============================================================================
//
// Every probe below goes through `CommandService` rather than
// `node:child_process.spawnSync`, which blocks the event loop for the whole
// probe and whose `timeout:` is advisory: it returns, but nothing guarantees
// the child is gone. The service acquires each child with
// `Effect.acquireRelease`, so a deadline terminates it.
//
// `spawnSync`'s `maxBuffer` also silently TRUNCATES `ps` and `lsof` output,
// and a truncated `ps` means candidates this sweep never sees. The service
// reads the whole stream.

/** Run a probe, tolerating a non-zero exit, and return its stdout (empty on failure). */
const probe = (
  argv: readonly string[],
  timeout: number
): Effect.Effect<{ readonly ok: boolean; readonly stdout: string }, never, never> =>
  spawn(argv, { timeout, throwOnError: false }).pipe(
    Effect.map((result) => ({ ok: result.exitCode === 0, stdout: result.stdout })),
    // A probe that cannot run leaves the sweep with less information, never
    // with a wrong answer: the decision function treats a missing cwd as
    // "leave alive". Logged rather than swallowed so a permanently broken
    // `lsof` is visible instead of looking like an empty machine.
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        printStderr(`  probe \`${argv.join(' ')}\` did not run: ${String(cause)}`)
      })
    ),
    Effect.orElseSucceed(() => ({ ok: false, stdout: '' })),
    Effect.provide(CommandServiceLive)
  )

/**
 * No worktree to scope to, so the sweep refuses.
 *
 * A TAGGED error rather than a global one: this is the single failure the sweep
 * can produce, and it must stay distinguishable from anything else that reaches
 * the same handler. An untagged `Error` merges with every other `Error` in the
 * failure channel, and this is a tool whose whole safety argument is knowing
 * exactly why it stopped.
 */
class NoWorktree extends Data.TaggedError('NoWorktree')<{ readonly message: string }> {}

/** Repo root for the directory this script was invoked from. Fails if absent. */
const worktreeRoot = (): Effect.Effect<string, NoWorktree> =>
  probe(['git', 'rev-parse', '--show-toplevel'], 10_000).pipe(
    Effect.flatMap(({ ok, stdout }) =>
      ok && stdout.trim()
        ? Effect.succeed(resolve(stdout.trim()))
        : new NoWorktree({
            message:
              'Not inside a git worktree - refusing to sweep. Run from a checkout, or pass --all.',
          })
    )
  )

/** Every process on the machine, as `{pid, ppid, command}`. */
const listProcesses = (): Effect.Effect<
  readonly { readonly pid: number; readonly ppid: number; readonly command: string }[]
> =>
  probe(['ps', '-A', '-o', 'pid=,ppid=,args='], 30_000).pipe(
    Effect.map(({ ok, stdout }) =>
      ok
        ? stdout
            .split('\n')
            .map(parsePsLine)
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
        : []
    )
  )

/**
 * Resolve the cwd of many pids in ONE probe where possible.
 *
 * macOS has no `/proc`, so `lsof -a -p <csv> -d cwd -Fpn` is the only batched
 * answer; it emits `p<pid>` / `fcwd` / `n<path>` triples. Linux reads
 * `/proc/<pid>/cwd` directly, which is cheaper and always available. A pid that
 * answers nothing maps to `null`, which the decision treats as "leave alive".
 */
const resolveCwds = (pids: readonly number[]): Effect.Effect<ReadonlyMap<number, string | null>> =>
  Effect.gen(function* () {
    const out = new Map<number, string | null>(pids.map((pid) => [pid, null]))
    if (pids.length === 0) return out

    if (process.platform === 'linux') {
      // Sequential, and deliberately so: the concurrency here would be bounded
      // by the same `ps` snapshot that is already stale, and a burst of
      // `readlink` children is the opposite of what a cleanup tool should do to
      // a machine someone has just reported as loaded.
      for (const pid of pids) {
        const link = yield* probe(['readlink', '-f', `/proc/${pid}/cwd`], 5000)
        if (link.ok && link.stdout.trim()) out.set(pid, link.stdout.trim())
      }
      return out
    }

    // lsof exits non-zero when SOME pid has gone; its partial stdout is still good.
    const { stdout } = yield* probe(
      ['lsof', '-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn'],
      60_000
    )
    let current: number | null = null
    for (const line of stdout.split('\n')) {
      if (line.startsWith('p')) {
        const pid = Number(line.slice(1))
        current = Number.isFinite(pid) ? pid : null
      } else if (line.startsWith('n') && current !== null) {
        out.set(current, line.slice(1))
      }
    }
    return out
  })

/** SIGKILL one pid. A process that already exited is a success, not an error. */
const killPid = (pid: number): boolean => {
  try {
    process.kill(pid, 'SIGKILL')
    return true
  } catch {
    // Already gone between the `ps` snapshot and now — which is the ordinary
    // case for a sweep, not an error worth reporting.
    return false
  }
}

// =============================================================================
// Docker (opt-in only — see the header for why)
// =============================================================================

const TEST_IMAGE_PREFIXES = [
  'pgvector/pgvector',
  'postgres:',
  'axllent/mailpit',
  'pgsty/minio', // the E2E S3 server — pinned in specs/fixtures/storage.ts
  'minio/minio', // pre-2026-09 image; still reaps containers started from it
  'testcontainers/ryuk',
] as const

const reapDockerContainers = (dryRun: boolean): Effect.Effect<void> =>
  Effect.gen(function* () {
    const listed = yield* probe(['docker', 'ps', '--format', '{{.ID}}\t{{.Image}}'], 30_000)
    if (!listed.ok || !listed.stdout.trim()) {
      console.log('  No Docker containers running (or Docker unavailable).')
      return
    }
    const stale = listed.stdout
      .trim()
      .split('\n')
      .map((line) => line.split('\t'))
      .filter(([id, image]) => id && image && TEST_IMAGE_PREFIXES.some((p) => image.startsWith(p)))
      .map(([id]) => id as string)

    if (stale.length === 0) {
      console.log('  No stale test containers found.')
      return
    }
    if (dryRun) {
      console.log(`  Would stop ${stale.length} test container(s): ${stale.join(' ')}`)
      return
    }
    yield* probe(['docker', 'stop', ...stale], 60_000)
    yield* probe(['docker', 'container', 'prune', '-f'], 30_000)
    console.log(`  Removed ${stale.length} stale test container(s).`)
  })

// =============================================================================
// Entry point
// =============================================================================

const HELP = `Reap this worktree's leaked Bun processes and compiled Sovrium servers.

  bun run test:cleanup                  sweep THIS worktree
  bun run test:cleanup -- --dry-run     list what would be killed
  bun run test:cleanup -- --all         EVERY bun process, machine-wide,
                                        plus the Docker test-container reap

Default scope is the worktree containing the current directory. Processes in
other worktrees, and processes whose cwd cannot be resolved, are left alive.`

const main = (): Effect.Effect<number> =>
  Effect.gen(function* () {
    const argv = new Set(process.argv.slice(2))
    if (argv.has('--help') || argv.has('-h')) {
      console.log(HELP)
      return 0
    }
    const dryRun = argv.has('--dry-run')
    const all = argv.has('--all')

    if (process.platform !== 'darwin' && process.platform !== 'linux') {
      printStderr(`Unsupported platform '${process.platform}' - no cwd probe available.`)
      printStderr('  Refusing to sweep rather than killing processes it cannot attribute.')
      return 1
    }

    // Not inside a worktree is a REFUSAL, not a fall-back to machine-wide:
    // guessing here would be a `pkill -9 bun`.
    const rootOrFailure = yield* Effect.result(all ? Effect.succeed('') : worktreeRoot())
    if (rootOrFailure._tag === 'Failure') {
      printStderr(rootOrFailure.failure.message)
      return 1
    }
    const root = rootOrFailure.success

    const processes = yield* listProcesses()
    const parents = new Map(processes.map((p) => [p.pid, p.ppid] as const))
    // `--all` has no worktree root, so no binary path to anchor on: it keeps the
    // machine-wide Bun scope and matches no binary by basename.
    const binaryPaths = all ? [] : sovriumBinaryPaths(root)
    const inScope = processes.filter((p) => isReapCandidate(p.command, binaryPaths))
    const cwds = yield* resolveCwds(inScope.map((p) => p.pid))

    const candidates: readonly ProcessCandidate[] = inScope.map((p) => ({
      pid: p.pid,
      ppid: p.ppid,
      command: p.command,
      cwd: cwds.get(p.pid) ?? null,
    }))

    const scope: Scope = { root, protectedPids: ancestorsOf(process.pid, parents), all }
    const decisions = selectVictims(candidates, scope)

    console.log(formatReport(decisions, scope, dryRun))

    if (!dryRun) {
      const attempted = decisions.filter((d) => d.kind === 'kill')
      const killed = attempted.filter((d) => killPid(d.candidate.pid)).length
      if (attempted.length > 0) {
        console.log('')
        console.log(`Killed ${killed}/${attempted.length} in-scope process(es).`)
      }
    }

    console.log('')
    if (all) {
      console.log('Docker test containers (--all):')
      yield* reapDockerContainers(dryRun)
    } else {
      console.log('Docker test containers: SKIPPED. A container carries no worktree identity, and')
      console.log(
        '  concurrent runs reuse them on purpose - reap with `--all` when nothing else runs.'
      )
    }

    return 0
  })

if (import.meta.main) {
  process.exit(await Effect.runPromise(main()))
}
