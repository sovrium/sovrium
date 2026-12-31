/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printJournalWarning } from '@/infrastructure/logging/cli-output'
import { CommandService } from './command-service'

/**
 * Git Error Types
 */
export class GitError extends Data.TaggedError('GitError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * Execution mode for git change detection
 * - 'ci': Compare HEAD vs origin/main (for PR branches)
 * - 'local': Uncommitted changes only (for local development)
 */
export type ExecutionMode = 'ci' | 'local'

/**
 * Git Service Interface
 */
export interface GitService {
  /**
   * Auto-detect execution mode based on environment
   * - Returns 'ci' if GITHUB_ACTIONS=true and not on main branch
   * - Returns 'local' otherwise
   */
  readonly getMode: Effect.Effect<ExecutionMode, GitError>

  /**
   * Get list of changed files based on mode
   * - 'ci': Files changed between merge-base with origin/main and HEAD
   * - 'local': working-tree changes (staged + unstaged + untracked) UNION the
   *   commits this branch carries over the LOCAL base branch
   *
   * The local union is load-bearing for `bun run quality`'s smart E2E
   * selection. Working-tree-only detection meant that the moment a branch was
   * committed, its own changes became invisible: a clean tree reported "no
   * changed files detected", zero specs ran, and the run still summarised
   * green. That is the weakest E2E coverage of the whole cycle sitting exactly
   * where the strongest is wanted — the final pre-merge gate.
   */
  readonly getChangedFiles: (mode: ExecutionMode) => Effect.Effect<readonly string[], GitError>

  /**
   * Detect the base branch name (main or master)
   */
  readonly getBaseBranch: Effect.Effect<string, GitError>

  /**
   * Get the current branch name
   */
  readonly getCurrentBranch: Effect.Effect<string, GitError>
}

/**
 * Git Service Tag (for dependency injection)
 */
export const GitService = Context.Service<GitService>('GitService')

/**
 * Live Git Service Implementation
 */
/** What one git query produced. A non-zero exit is a VALUE, not a failure. */
interface GitQueryResult {
  /** True when git exited 0. */
  readonly ok: boolean
  /** Trimmed stdout; empty when the query failed or produced nothing. */
  readonly stdout: string
}

const DEGRADED: GitQueryResult = { ok: false, stdout: '' }

export const GitServiceLive = Layer.effect(
  GitService,
  Effect.gen(function* () {
    const cmd = yield* CommandService

    /**
     * Run one git query as ARGV, never as a shell string.
     *
     * Three properties:
     *
     *   1. **A deadline.** The spawn is asynchronous and honours the `timeout`
     *      this service passes it, so a wedged `git fetch` cannot hang the quality
     *      run.
     *   2. **No shell.** A branch name is an argument of its own, so no call site
     *      has to work out whether it is safe to interpolate.
     *   3. **Three answers kept apart.** Git answered "nothing", git exited
     *      non-zero because the ref legitimately does not exist, and git could not
     *      run at all. This is the seam that decides WHICH E2E SPECS RUN, so the
     *      third case silently narrowing the selection would be the expensive one.
     *
     * `throwOnError: false` turns the expected non-zero case into `ok: false`,
     * which callers can read. What is left in the failure channel is
     * transport-level — the binary missing, the spawn refused, the deadline
     * blown — and that IS abnormal, so it is logged with its cause before it
     * degrades (E6). Degrading rather than failing is still correct: a broken
     * git query must WIDEN the E2E selection, never abort a quality run.
     */
    const gitQuery = (args: readonly string[], why: string): Effect.Effect<GitQueryResult, never> =>
      cmd.spawn(['git', ...args], { throwOnError: false }).pipe(
        Effect.map((result) => ({ ok: result.exitCode === 0, stdout: result.stdout.trim() })),
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            printJournalWarning(
              'git',
              `\`git ${args.join(' ')}\` could not run, so ${why}. ` +
                `Falling back, which widens the selection rather than narrowing it.\n` +
                Cause.pretty(cause)
            )
          })
        ),
        Effect.orElseSucceed(() => DEGRADED)
      )

    const getBaseBranch: Effect.Effect<string, GitError> = Effect.gen(function* () {
      // Try to detect main branch name from remote
      const branches = yield* gitQuery(
        ['branch', '-r', '--list', 'origin/main', 'origin/master'],
        'the base branch could not be detected from the remote'
      )

      if (branches.stdout.includes('origin/main')) return 'main'
      if (branches.stdout.includes('origin/master')) return 'master'
      return 'main' // Default to main
    })

    const getCurrentBranch: Effect.Effect<string, GitError> = Effect.gen(function* () {
      const branch = yield* gitQuery(
        ['rev-parse', '--abbrev-ref', 'HEAD'],
        'the current branch name is unknown'
      )
      return branch.ok && branch.stdout !== '' ? branch.stdout : 'main'
    })

    const getMode: Effect.Effect<ExecutionMode, GitError> = Effect.gen(function* () {
      const isGitHubActions = process.env.GITHUB_ACTIONS === 'true'
      const isCI = process.env.CI === 'true'

      if (isGitHubActions || isCI) {
        // Check if we're on a feature branch (not main)
        const currentBranch = yield* getCurrentBranch
        const mainBranch = yield* getBaseBranch

        // If on main, use local mode to check uncommitted changes
        if (currentBranch === mainBranch) {
          return 'local' as ExecutionMode
        }
        return 'ci' as ExecutionMode
      }
      return 'local' as ExecutionMode
    })

    /**
     * Files this branch changed relative to its merge-base with the base
     * branch, resolved against the LOCAL ref when one exists.
     *
     * Local first, `origin/` second, on purpose: a worktree is routinely
     * rebased onto local `main` while `origin/main` lags behind by several
     * merges, and diffing against the stale remote would over-select every
     * file the local base already carries. Any failure degrades to `[]` —
     * this widens the E2E selection, so a broken git query must never turn
     * into a hard error in a quality run.
     */
    const getBranchCommittedFiles = (): Effect.Effect<readonly string[], GitError> =>
      Effect.gen(function* () {
        const baseBranch = yield* getBaseBranch
        const currentBranch = yield* getCurrentBranch

        // On the base branch itself there is no branch delta to add.
        if (currentBranch === baseBranch) return []

        // A non-zero exit here is the EXPECTED "that ref does not exist locally"
        // answer, which is why this reads the exit code rather than swallowing a
        // failure.
        const localBase = yield* gitQuery(
          ['rev-parse', '--verify', '--quiet', baseBranch],
          `the local \`${baseBranch}\` could not be resolved`
        )
        const baseRef =
          localBase.ok && localBase.stdout !== '' ? baseBranch : `origin/${baseBranch}`

        const mergeBase = yield* gitQuery(
          ['merge-base', 'HEAD', baseRef],
          `the merge-base with \`${baseRef}\` is unknown, so this branch's committed changes are not added to the selection`
        )
        if (!mergeBase.ok || mergeBase.stdout === '') return []

        const diff = yield* gitQuery(
          ['diff', '--name-only', `${mergeBase.stdout}...HEAD`],
          "this branch's committed changes are not added to the selection"
        )

        return diff.stdout.split('\n').filter((f) => f.length > 0)
      })

    const getChangedFiles = (mode: ExecutionMode): Effect.Effect<readonly string[], GitError> =>
      Effect.gen(function* () {
        if (mode === 'local') {
          // Get all uncommitted changes: staged + unstaged + untracked
          const staged = yield* gitQuery(
            ['diff', '--name-only', '--cached'],
            'staged changes are not in the selection'
          )

          const unstaged = yield* gitQuery(
            ['diff', '--name-only'],
            'unstaged changes are not in the selection'
          )

          const untracked = yield* gitQuery(
            ['ls-files', '--others', '--exclude-standard'],
            'untracked files are not in the selection'
          )

          // ...UNION what this branch has already COMMITTED over local `main`.
          // Without this, committing your work hides it from the gate.
          const committed = yield* getBranchCommittedFiles()

          const allFiles = [
            ...staged.stdout.split('\n'),
            ...unstaged.stdout.split('\n'),
            ...untracked.stdout.split('\n'),
            ...committed,
          ]

          // Deduplicate and filter empty strings
          return [...new Set(allFiles)].filter((f) => f.length > 0)
        }

        // CI mode: Compare HEAD against merge-base with main
        const baseBranch = yield* getBaseBranch

        // Fetch the base branch to ensure we have the latest. The shell form of
        // this was `… 2>/dev/null || true`; as argv, `throwOnError: false` IS
        // the `|| true` and the ignored stderr is simply never printed.
        yield* gitQuery(
          ['fetch', 'origin', `${baseBranch}:${baseBranch}`],
          `the local \`${baseBranch}\` may be behind the remote`
        )

        // Find the merge-base (common ancestor)
        const mergeBase = yield* gitQuery(
          ['merge-base', 'HEAD', `origin/${baseBranch}`],
          `the merge-base with \`origin/${baseBranch}\` is unknown, so the selection falls back to the last commit`
        )
        const mergeBaseRef = mergeBase.ok && mergeBase.stdout !== '' ? mergeBase.stdout : 'HEAD~1'

        // Get files changed since merge-base
        const diff = yield* gitQuery(
          ['diff', '--name-only', `${mergeBaseRef}...HEAD`],
          'no changed files can be determined, so no specs are selected'
        )

        return diff.stdout.split('\n').filter((f) => f.length > 0)
      })

    return GitService.of({
      getMode,
      getChangedFiles,
      getBaseBranch,
      getCurrentBranch,
    })
  })
)

/**
 * Helper functions for common operations
 */

/**
 * Get execution mode (auto-detect CI vs local)
 * @public
 */
export const getMode = GitService.pipe(Effect.flatMap((s) => s.getMode))

/**
 * Get changed files based on execution mode
 * @public
 */
export const getChangedFiles = (mode: ExecutionMode) =>
  GitService.pipe(Effect.flatMap((s) => s.getChangedFiles(mode)))

/**
 * Get base branch name (main or master)
 * @public
 */
export const getBaseBranch = GitService.pipe(Effect.flatMap((s) => s.getBaseBranch))

/**
 * Get current branch name
 * @public
 */
export const getCurrentBranch = GitService.pipe(Effect.flatMap((s) => s.getCurrentBranch))
