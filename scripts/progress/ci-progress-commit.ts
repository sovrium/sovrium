/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The spec-progress regeneration the `release:` commit carries.
 *
 *   bun run scripts/progress/ci-progress-commit.ts stage
 *
 * ## Why in the release commit
 *
 * A bot commit after every push would double the history for a derived file. So
 * the release job (`Cut the Release` in `.github/workflows/ci.yml`) runs `stage`
 * on its clean checkout, before any release edit, and commits what `stage`
 * staged together with the version bump and the changelog. Progress status is derived from spec FILES,
 * never from a test result, so nothing here waits for anything.
 *
 * ## stage
 *
 * On the checked-out commit:
 *   1. `bun run progress --no-error --update-stories`;
 *   2. `build:docs` then `build:css-assets` — CSS LAST, because its Tailwind
 *      corpus scans `src/`, which holds the docs payload;
 *   3. stage {@link COMMIT_PATHS}; a tracked file modified but NOT staged is an
 *      error, because the drift assertion below would then measure the working
 *      tree instead of the commit;
 *   4. ASSERT `check-generated-assets-drift.ts` exits 0 on that staged tree —
 *      a third story-fed generator nobody added to step 2 must fail HERE,
 *      loudly, rather than leave a stale payload on the tag.
 *
 * Exits 1 on any failure, which fails the `release` job before anything is
 * committed or tagged.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'

/**
 * What the release commit may carry from the regeneration. `SPEC-WARNINGS.md` is deliberately
 * ABSENT: it is gitignored, and `git add` on an ignored file exits 1.
 */
export const COMMIT_PATHS: readonly string[] = [
  'SPEC-PROGRESS.md',
  'README.md',
  'scripts/progress/feature-priorities.generated.ts',
  'src/infrastructure/assets/embedded-docs.generated.ts',
  'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
  'src/infrastructure/css/generated-css-assets.generated.ts',
  'docs/user-stories/',
]

/** The regenerations, in order. The order is load-bearing (see the header). */
export const REGENERATE: readonly (readonly string[])[] = [
  ['bun', 'run', 'progress', '--no-error', '--update-stories'],
  ['bun', 'run', 'build:docs'],
  ['bun', 'run', 'build:css-assets'],
]

export const DRIFT_ASSERTION: readonly string[] = [
  'bun',
  'run',
  'scripts/drift/check-generated-assets-drift.ts',
]

export interface Exec {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** One child process. `live: true` streams to the job log instead of capturing. */
export type Runner = (
  argv: readonly string[],
  options: { readonly cwd: string; readonly live?: boolean; readonly timeoutMs?: number }
) => Promise<Exec>

export interface Io {
  /** The checkout every command runs in. */
  readonly cwd: string
  readonly run: Runner
  readonly log: (line: string) => void
}

/** Generators are minutes at worst on a loaded runner; git is seconds. */
const LONG_MS = 10 * 60_000
const GIT_MS = 3 * 60_000

const git = (io: Io, args: readonly string[]): Promise<Exec> =>
  io.run(['git', ...args], { cwd: io.cwd, timeoutMs: GIT_MS })

class StepFailed extends Error {}

const must = async (io: Io, argv: readonly string[], live = false): Promise<Exec> => {
  const result = await io.run(argv, { cwd: io.cwd, live, timeoutMs: live ? LONG_MS : GIT_MS })
  if (result.code !== 0) {
    throw new StepFailed(
      `\`${argv.join(' ')}\` exited ${result.code}${result.stderr ? `: ${result.stderr.trim()}` : ''}`
    )
  }
  return result
}

/**
 * Steps 1–4 of `stage`, on whatever tree is checked out. Returns the staged
 * file list (empty when nothing changed). Throws {@link StepFailed} on a dirty
 * unstaged tree or a red drift assertion.
 */
export const regenerateAndStage = async (io: Io): Promise<readonly string[]> => {
  for (const argv of REGENERATE) await must(io, argv, true)
  for (const path of COMMIT_PATHS) {
    if (existsSync(join(io.cwd, path))) await must(io, ['git', 'add', '--', path])
  }
  const staged = (await must(io, ['git', 'diff', '--cached', '--name-only'])).stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (staged.length === 0) return []

  const unstaged = (await git(io, ['diff', '--name-only'])).stdout.trim()
  if (unstaged !== '') {
    throw new StepFailed(
      `progress left tracked files modified but unstaged — the drift assertion would not measure the commit:\n${unstaged}`
    )
  }
  const drift = await io.run(DRIFT_ASSERTION, { cwd: io.cwd, live: true, timeoutMs: LONG_MS })
  if (drift.code !== 0) {
    throw new StepFailed(
      'the release commit would leave main with stale generated assets — refusing it. Add the named regenerator to REGENERATE in scripts/progress/ci-progress-commit.ts.'
    )
  }
  const after = (await git(io, ['diff', '--name-only'])).stdout.trim()
  if (after !== '') {
    throw new StepFailed(`Generated Assets Drift left the tree dirty after a green run:\n${after}`)
  }
  return staged
}

/** The live runner: `CommandService`, the one place `scripts/` starts a child. */
export const liveRunner: Runner = (argv, options) =>
  Effect.runPromise(
    spawn(argv, {
      cwd: options.cwd,
      timeout: options.timeoutMs ?? GIT_MS,
      throwOnError: false,
      inherit: options.live === true,
    }).pipe(
      Effect.map((result) => ({
        code: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      })),
      Effect.catch((error) =>
        Effect.succeed({ code: 1, stdout: '', stderr: `${error._tag}: ${error.command}` })
      ),
      Effect.provide(CommandServiceLive)
    )
  )

if (import.meta.main) {
  const [command] = process.argv.slice(2)
  const io: Io = {
    cwd: process.cwd(),
    run: liveRunner,
    log: (line) => console.log(line),
  }
  if (command !== 'stage') {
    console.log('usage: ci-progress-commit.ts stage — see the header')
    process.exit(2)
  }
  try {
    const files = await regenerateAndStage(io)
    io.log(
      files.length === 0
        ? 'progress: the regenerations changed nothing.'
        : `progress: staged ${files.length} file(s) for the release commit:\n${files.map((f) => `  ${f}`).join('\n')}`
    )
  } catch (error: unknown) {
    process.stderr.write(`::error::${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
