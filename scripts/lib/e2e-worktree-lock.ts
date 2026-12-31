/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-worktree E2E lock: one `bun test:e2e` at a time IN ONE WORKTREE.
 *
 * WHY. Two E2E runs in the same checkout share its ports (`.env.local`), its `test-results/`, its
 * Playwright report and its database files, so the second one turns the first one red in ways
 * that read as product failures. The machine-wide heavy-gate lock (`scripts/lib/quality-lock.ts`)
 * does not cover this: a single-file iteration (`bun test:e2e -- <file> --grep <ID>`) takes no
 * machine lock, by design, so without this lock two of them in one worktree would collide.
 *
 * WHAT. A directory `sovrium-e2e-run.lock` inside THIS worktree's git directory (`.git/` in the
 * primary checkout, `.git/worktrees/<name>/` in a linked one), never in the common directory, so
 * it is per worktree by construction and never machine-wide. It reuses the heavy-gate lock's
 * primitives (atomic `mkdir`, a holder file with pid, worktree, start and command, a break mutex):
 *
 * - **Held**: a live holder refuses the second run at once, naming its pid and command. There is
 *   no wait and no wait loop: the caller decides whether to wait for its own run.
 * - **Stale**: a holder whose pid is dead (a run killed by SIGKILL, a crashed host) is broken and
 *   taken on the next run, which says so.
 * - **Released**: on every exit of the holder (the `exit` hook), and only by the holder.
 *
 * Exempt: `--list`, `--help` (nothing boots). The quality run's Smart E2E step spawns Playwright
 * itself, so it takes the same lock through {@link takeWorktreeE2eLockAt}: a single-file run beside
 * it is refused, and the step itself fails, naming the holder, when a single-file run got there
 * first. Shared by two scripts, so it lives in `lib/`.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import {
  describeQualityLockHolder,
  liveQualityLockDeps,
  releaseQualityLock,
  tryAcquireQualityLock,
  type QualityLockDeps,
} from './quality-lock'

/** The lock directory's name inside the worktree's git directory. */
export const E2E_WORKTREE_LOCK_DIRNAME = 'sovrium-e2e-run.lock'

/** Flags with which Playwright boots nothing, so the run needs no lock. */
const LOCK_FREE_FLAGS: ReadonlySet<string> = new Set(['--list', '--help', '-h'])

/** Whether a run with these Playwright arguments takes the worktree lock. */
export const needsWorktreeLock = (args: readonly string[]): boolean =>
  !args.some((arg) => LOCK_FREE_FLAGS.has(arg))

/**
 * This worktree's own git directory, read from the filesystem (no `git` spawn): `<root>/.git`
 * when it is a directory, the `gitdir:` target when it is a file (a linked worktree).
 * `undefined` outside a git checkout.
 */
export const worktreeGitDir = (
  root: string,
  fs: {
    readonly isDirectory: (path: string) => boolean | undefined
    readonly readFile: (path: string) => string | undefined
  }
): string | undefined => {
  const dotGit = join(root, '.git')
  const isDir = fs.isDirectory(dotGit)
  if (isDir === undefined) return undefined
  if (isDir) return dotGit
  const match = /^gitdir:\s*(.+)$/m.exec(fs.readFile(dotGit) ?? '')
  const target = match?.[1]?.trim()
  if (target === undefined || target === '') return undefined
  return isAbsolute(target) ? target : resolve(root, target)
}

/** The real filesystem for {@link worktreeGitDir}. */
export const liveGitDirFs = {
  isDirectory: (path: string): boolean | undefined =>
    existsSync(path) ? statSync(path).isDirectory() : undefined,
  readFile: (path: string): string | undefined => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return undefined
    }
  },
}

/** The outcome of taking the worktree lock. */
export type WorktreeLockOutcome =
  | { readonly kind: 'acquired'; readonly release: () => boolean; readonly notice?: string }
  | { readonly kind: 'held'; readonly message: string }

/** Take the lock at `lockDir`, never waiting. */
export const takeWorktreeE2eLock = (
  lockDir: string,
  deps: QualityLockDeps
): WorktreeLockOutcome => {
  const attempt = tryAcquireQualityLock(lockDir, deps)
  if (attempt.kind === 'held') {
    return {
      kind: 'held',
      message:
        `e2e-run: another E2E run holds this worktree's lock: ` +
        `${describeQualityLockHolder(attempt.holder)}. Two runs in one worktree share its ports, ` +
        `test-results/ and database, so this one did not start. Wait for that run to end (or stop ` +
        `it by its pid), then run again; the next run breaks a holder whose pid has died.`,
    }
  }
  const release = () => releaseQualityLock(lockDir, deps)
  const stale = attempt.brokeStale
  return stale === undefined
    ? { kind: 'acquired', release }
    : {
        kind: 'acquired',
        release,
        notice: `e2e-run: broke a stale worktree E2E lock (${
          stale === 'holderless' ? 'no holder file' : describeQualityLockHolder(stale)
        }, its process is gone).`,
      }
}

/**
 * Take this worktree's E2E lock under `command` (the holder line a refused run prints), never
 * waiting. `undefined` when the checkout has no git directory: nothing to lock against. The
 * caller releases an acquired lock itself, on every exit of the step it guards.
 */
export const takeWorktreeE2eLockAt = (
  root: string,
  command: string
): WorktreeLockOutcome | undefined => {
  const gitDir = worktreeGitDir(root, liveGitDirFs)
  return gitDir === undefined
    ? undefined
    : takeWorktreeE2eLock(
        join(gitDir, E2E_WORKTREE_LOCK_DIRNAME),
        liveQualityLockDeps(root, command)
      )
}

/**
 * Take this worktree's E2E lock for a run spawning `argv` (`args` as the caller typed them),
 * releasing it on exit. `false` when another run holds it (the refusal is already printed);
 * `true` when taken, when the run needs no lock, or when the checkout has no git directory.
 */
export const holdWorktreeE2eLock = (
  root: string,
  argv: readonly string[],
  args: readonly string[],
  log: (line: string) => void
): boolean => {
  if (!needsWorktreeLock(argv)) return true
  const outcome = takeWorktreeE2eLockAt(root, `bun test:e2e ${args.join(' ')}`.trim())
  if (outcome === undefined) return true
  if (outcome.kind === 'held') {
    log(outcome.message)
    return false
  }
  if (outcome.notice !== undefined) log(outcome.notice)
  process.on('exit', () => void outcome.release())
  return true
}
