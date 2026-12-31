/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Kill the app servers THIS worktree started, and nothing else.
 *
 * ─── WHY A MACHINE-WIDE SWEEP IS A BUG, NOT A BLUNT INSTRUMENT ─────────────
 *
 * `pkill -9 -f "bun.*src/cli/index.ts"` matches by COMMAND LINE, and every
 * worktree on the machine runs the same command line. Several are routinely
 * checked out at once, so one worker's teardown would SIGKILL a neighbour's
 * live preview server and its in-flight E2E run. The damage is invisible at the
 * scene: a SIGKILLed process surfaces as exit 137 with no diagnostic, so it
 * reads as a flaky test rather than as a peer having shot it.
 *
 * The discriminating fact is the process's CWD. A server this worktree spawned
 * runs from inside this worktree; a neighbour's does not. So candidates are
 * enumerated, each cwd is resolved, and only those inside `git rev-parse
 * --show-toplevel` are killed — BY PID, never by pattern.
 *
 * ─── FAIL SAFE, IN BOTH DIRECTIONS ─────────────────────────────────────────
 *
 * A pid whose cwd cannot be resolved is SKIPPED rather than killed. `lsof` may
 * be missing, the process may have exited between enumeration and resolution,
 * and a permission error is indistinguishable from either. Leaving a zombie
 * behind costs a port; killing a process on a guess costs a peer's work, and
 * only the second is unrecoverable.
 *
 * An unresolvable ROOT skips the sweep entirely, for the same reason: with no
 * root there is no "inside", and the only fallback would be the machine-wide
 * kill this module exists to replace.
 *
 * ─── ONE DECISION, SHARED WITH THE MANUAL SWEEP ────────────────────────────
 *
 * The verdict is `selectVictims` from `scripts/dev/kill-zombie-processes.ts` — the
 * same function `bun run test:cleanup` runs — rather than a second copy here. Two
 * answers to "which processes are ours" would drift, and the direction they drift
 * in is a peer's work: one sweeper sparing a process the other kills is a bug
 * nobody can reproduce.
 *
 * That module is import-safe (`if (import.meta.main)` guards its `main`), so
 * importing it costs nothing at load.
 *
 * What stays here is the IO, and it is deliberately MORE TOLERANT than the
 * script's: this path runs inside a Playwright teardown, where a missing `lsof`
 * or a git that cannot answer must degrade to "sweep nothing" rather than throw
 * and mask the test result that was actually being reported.
 */

import { readlinkSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { parsePsLine, selectVictims } from '../dev/kill-zombie-processes'
import { CommandServiceLive, spawn } from './effect/command-service'
import type { ProcessCandidate } from '../dev/kill-zombie-processes'

/**
 * The pids to kill, out of candidates whose cwds are already resolved.
 *
 * A thin adaptation of {@link selectVictims} and nothing more — the verdict is
 * that function's. What this pins is the ADAPTATION, which is where a wrapper
 * goes wrong: an unresolvable cwd must arrive as `null` (the shape the decision
 * reads as "leave alive"), and only `kill` decisions may reach a signal.
 *
 * Pure, so it is unit-testable without spawning anything and without
 * `mock.module` — which contaminates Bun's process-global module cache for
 * every other test file in the run.
 */
export const victimPidsOf = (
  candidates: readonly ProcessCandidate[],
  root: string
): readonly number[] =>
  selectVictims(candidates, { root, protectedPids: new Set([process.pid]), all: false })
    .filter((decision) => decision.kind === 'kill')
    .map((decision) => decision.candidate.pid)

/**
 * Run a probe, via {@link spawn} (SC2) rather than `node:child_process.execFileSync`
 * — which blocks the event loop for the call and takes no deadline. Tolerates
 * ANY failure (non-zero exit, missing binary, timeout) by resolving `undefined`,
 * matching the try/catch-to-fallback shape every call site here already had:
 * this path runs inside a Playwright teardown, where a missing `lsof` or a git
 * that cannot answer must degrade to "sweep nothing" rather than reject and
 * mask the test result that was actually being reported.
 */
const probe = (argv: readonly string[]): Effect.Effect<string | undefined> =>
  spawn(argv, { timeout: 10_000, throwOnError: false }).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : undefined)),
    // effect-swallow: a probe that cannot answer must degrade to "sweep nothing"
    Effect.orElseSucceed(() => undefined),
    Effect.provide(CommandServiceLive)
  )

/** This worktree's root, or `undefined` when git cannot answer. */
const worktreeRoot = (): Effect.Effect<string | undefined> =>
  probe(['git', 'rev-parse', '--show-toplevel'])

/**
 * Does this command line run the Sovrium CLI — from source under Bun, or as one
 * of the compiled binaries the harness may spawn?
 *
 * Two shapes, because `SOVRIUM_E2E_BINARY` lets the E2E harness boot the
 * compiled `./sovrium` instead of `bun run src/cli/index.ts`, and a sweep that
 * knew only the second would leave every leaked binary server holding its
 * port. The source shape is anchored on `bun` at the HEAD of the command line
 * (`/opt/homebrew/bin/bun run …` matches, a shell or an editor merely
 * mentioning the path does not). The binary shape is an EXACT executable path,
 * never a basename: an installed `sovrium` the developer runs from inside the
 * worktree is not the harness's to kill.
 *
 * Pure, so both shapes and the negatives are pinned by a unit test.
 */
export const isSovriumProcessCommand = (
  command: string,
  binaryPaths: readonly string[]
): boolean => {
  if (/^\S*bun\s(?:.*\s)?\S*src\/cli\/index\.ts(?:\s|$)/.test(command)) return true
  return binaryPaths.some((path) => command === path || command.startsWith(`${path} `))
}

/**
 * The compiled binaries a server in this worktree may be running as: the
 * build's own `./sovrium`, and whatever `SOVRIUM_E2E_BINARY` names (resolved
 * against the root, as the harness resolves it in
 * `specs/fixtures/spawn-sovrium.ts`).
 */
export const sovriumBinaryPaths = (root: string, env = process.env): readonly string[] => {
  const raw = env.SOVRIUM_E2E_BINARY?.trim()
  const named = raw === undefined || raw === '' ? [] : [isAbsolute(raw) ? raw : resolve(root, raw)]
  return [...new Set([join(root, 'sovrium'), ...named])]
}

/**
 * Pids whose command line runs the Sovrium CLI, in either shape.
 *
 * Enumerated with `ps` and matched in-process rather than with one `pgrep -f`
 * regex: the binary shape is an exact path, which a regex would have to escape,
 * and `pgrep` cannot print a full command line portably (`-l` is the name on
 * Linux, `-a` does not exist on macOS).
 */
const cliServerPids = (root: string): Effect.Effect<readonly number[]> =>
  probe(['ps', '-A', '-o', 'pid=,ppid=,args=']).pipe(
    Effect.map((stdout) => {
      if (stdout === undefined) return []
      const binaries = sovriumBinaryPaths(root)
      return stdout
        .split('\n')
        .map(parsePsLine)
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
        .filter((entry) => isSovriumProcessCommand(entry.command, binaries))
        .map((entry) => entry.pid)
    })
  )

/**
 * Resolve one pid's cwd.
 *
 * macOS has no `/proc`, so `lsof` is the only route there; Linux reads the
 * symlink in-process (kept as a plain synchronous `readlinkSync` — it is
 * already total via its own try/catch, so routing it through a child process
 * would only add latency, not safety). `lsof` is asked per-pid rather than
 * batched, because a batched call that partially fails is harder to attribute
 * than one that fails for a single pid — and the candidate set here is a
 * handful of servers, not a process table. Callers resolve many pids
 * CONCURRENTLY (`Effect.all` below) rather than this function batching them
 * itself, which is what makes that per-pid granularity free.
 */
const resolveCwd = (pid: number): Effect.Effect<string | null> => {
  // Linux reads the symlink in-process: cheaper than a subprocess, always
  // available, and it cannot be defeated by a `readlink` that is not on PATH.
  if (process.platform === 'linux') {
    return Effect.sync(() => {
      try {
        return readlinkSync(`/proc/${pid}/cwd`)
      } catch {
        return null
      }
    })
  }
  // `-a` ANDs the filters. WITHOUT it `lsof` ORs them and dumps the cwd of EVERY
  // process on the machine, so reading "the last n line" returns an unrelated
  // path and the scoping decision becomes noise.
  return probe(['lsof', '-a', '-p', String(pid), '-d', 'cwd', '-F', 'n']).pipe(
    Effect.map((stdout) => {
      if (stdout === undefined) return null
      const line = stdout.split('\n').findLast((entry) => entry.startsWith('n'))
      return line === undefined ? null : line.slice(1)
    })
  )
}

/**
 * Kill every Sovrium CLI server whose cwd is inside this worktree.
 *
 * A no-op on Windows and on any platform without `ps` — the sweep is a
 * safety net over the fixture's own per-process teardown, never the primary
 * path, so declining to run it costs a port rather than a test.
 */
const killBunServersInThisWorktreeEffect = (): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (process.platform !== 'darwin' && process.platform !== 'linux') return

    const root = yield* worktreeRoot()
    if (root === undefined) return

    const pids = yield* cliServerPids(root)

    // `ppid` and `command` are not read by the worktree decision — only the
    // self guard uses `command`, and this candidate set is CLI servers, never
    // the sweeper. They are filled honestly rather than left out, so a future
    // guard that does read them is not silently handed a blank. Resolved
    // CONCURRENTLY: each is an independent `lsof`/`readlink`, and the
    // synchronous version paid these one at a time only because it had no
    // other choice.
    const candidates: readonly ProcessCandidate[] = yield* Effect.forEach(
      pids,
      (pid) =>
        resolveCwd(pid).pipe(
          Effect.map((cwd): ProcessCandidate => ({
            pid,
            ppid: 0,
            command: 'sovrium server',
            cwd,
          }))
        ),
      { concurrency: 8 }
    )

    // `process.kill` is a plain synchronous throw, not an Effect: a pid may have
    // exited between resolution and signal, which is already the outcome this
    // function wanted. Wrapped in `Effect.try` so the generator expresses its
    // error handling the way every other line in it does, rather than carrying
    // the one bare `try/catch` in the file.
    for (const pid of victimPidsOf(candidates, root)) {
      yield* Effect.try({
        try: () => {
          process.kill(pid, 'SIGKILL')
        },
        catch: () => undefined,
      }).pipe(
        // effect-swallow: the pid exited between resolution and signal, which is the goal
        Effect.orElseSucceed(() => undefined)
      )
    }
  })

/**
 * Promise-returning entry point. **Await it.** `Effect.runPromise` starts the
 * sweep on call, but its first step is a `git` subprocess and every pid then
 * needs `ps` and `lsof` to answer, so NO signal goes out until those probes
 * resolve. Called fire-and-forget from a global teardown, the Playwright
 * process would exit first and the sweep would kill nothing.
 */
export const killBunServersInThisWorktree = (): Promise<void> =>
  Effect.runPromise(killBunServersInThisWorktreeEffect())
