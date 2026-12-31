#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Release Script — Manual override for Sovrium releases
 *
 * PRIMARY: a `release:` commit pushed to main. `Cut the Release` in
 *   `.github/workflows/ci.yml` bumps, commits and tags; the tag starts release.yml.
 *
 * THIS SCRIPT: the way out when that cannot cut one — a tag whose release died
 *   and whose repair is no releasable commit, or an explicit version.
 *   Writes the same files, commits, and tags locally. Does NOT push.
 *
 * Usage:
 *   bun run release patch                          # 0.0.2 → 0.0.3
 *   bun run release minor                          # 0.0.2 → 0.1.0
 *   bun run release major                          # 0.0.2 → 1.0.0
 *   bun run release 1.2.3                          # Explicit version
 *
 * Options:
 *   --dry-run            Show what would happen without making changes
 *   --message "…"        Release summary for CHANGELOG (default: "Release X.Y.Z")
 *
 * A tree that carries a pending release (`carried-release.ts`) is released with
 * its notes, not with the message, and under its version only.
 *
 * After running:
 *   git push --atomic origin main --follow-tags
 * The commit is `release: X.Y.Z`: CI sees the tag already on it and cuts nothing.
 *
 * NOTE: a bump of effect, better-auth, drizzle, hono or bun records its tag with
 *   `bun run vendor:fetch --update-pins`.
 *
 * ## Why this is an Effect program
 *
 * Three properties, none of them cosmetic for a tool that mutates a release:
 *
 *   1. **Every command has a deadline.** A wedged `bun install`, or a `git`
 *      waiting on a credential prompt, must not hang the release in the middle
 *      of a half-mutated working tree.
 *   2. **Commands are argv, not shell strings.** The commit message is
 *      operator-supplied and can carry a multi-line `Closes #N` footer, which
 *      needs no quoting as argv.
 *   3. **A partial run reports the tree it left behind.** See
 *      {@link mutationJournal} — this script rewrites files BEFORE it commits,
 *      so a failure between the two leaves real work on disk.
 *
 * ## What is deliberately NOT automated: rollback
 *
 * The obvious reading of "put the irreversible steps under `acquireRelease`" is
 * to undo them on failure. This script must not, and the reason is the repo's
 * Concurrent Agent Safety rule: several agents work in sibling worktrees, and a
 * `git checkout -- .`, `git reset --hard` or `git stash` here would destroy
 * whatever else is uncommitted in this tree. A release that fails half-way and
 * names the files it touched is recoverable in one command by a human; a release
 * that "helpfully" reverted is not recoverable at all.
 */

import { readFile } from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { analyze, createRealGitAdapter } from './analyze-commits'
import { readCarriedRelease } from './carried-release'
import { scrubPublicChangelog } from './public-changelog-internal-ids'
import {
  describeCommandError,
  RELEASE_CHILD_ENV,
  ReleaseAborted,
  stageReleaseFiles,
  writeReleaseFiles,
} from './release-files'
import type { CommandError, CommandService } from '../lib/effect/command-service'
import type * as Scope from 'effect/Scope'

// ─── Deadlines ─────────────────────────────────────────────────────
//
// Each number answers "how long can this legitimately take on a slow machine",
// rather than being a round figure. A deadline nobody can justify is the first
// thing someone raises when a run is merely slow.

/** A `git` plumbing call against a local repository. Seconds, or it is stuck. */
const GIT_TIMEOUT_MS = 30_000

// ─── Argument Parsing ──────────────────────────────────────────────

const args = process.argv.slice(2)

const dryRun = args.includes('--dry-run')
const messageIndex = args.indexOf('--message')
const customMessage =
  messageIndex !== -1 && args[messageIndex + 1] ? args[messageIndex + 1] : undefined
const closesIndex = args.indexOf('--closes')
const closesArg = closesIndex !== -1 && args[closesIndex + 1] ? args[closesIndex + 1] : undefined

// Filter out flags to get the bump argument
const positionalArgs = args.filter(
  (arg, i) =>
    arg !== '--dry-run' &&
    arg !== '--message' &&
    arg !== '--closes' &&
    (i === 0 || (args[i - 1] !== '--message' && args[i - 1] !== '--closes'))
)
const bumpArg = positionalArgs[0]

// ─── Helpers ───────────────────────────────────────────────────────

/**
 * Run a command as argv and return its trimmed stdout. Fails on a non-zero exit.
 *
 * `CommandService` stays in the requirement channel rather than being provided
 * here: the Layer belongs at the composition root ({@link main}), and providing
 * it per helper would build a fresh service for every git call.
 */
const run = (
  argv: readonly string[],
  timeout: number
): Effect.Effect<string, CommandError, CommandService> =>
  spawn(argv, { timeout, env: RELEASE_CHILD_ENV }).pipe(
    Effect.map((result) => result.stdout.trim())
  )

/** The notes of the release this tree carries, or null when it carries none. */
const carriedNotes = (version: string): Effect.Effect<string | null, ReleaseAborted> =>
  Effect.tryPromise({
    try: async () => {
      if ((await readCarriedRelease(process.cwd())) === null) return null
      const analysis = await analyze(createRealGitAdapter())
      if (analysis.newVersion === version) return analysis.changelog
      throw new Error(`this tree carries ${analysis.newVersion}, not ${version}`)
    },
    catch: (error) =>
      new ReleaseAborted({
        message: `Cannot take the carried notes: ${error instanceof Error ? error.message : String(error)}`,
      }),
  })

/** Run a command as argv, reporting only whether it succeeded. */
const succeeds = (
  argv: readonly string[],
  timeout: number
): Effect.Effect<boolean, CommandError, CommandService> =>
  spawn(argv, { timeout, throwOnError: false, env: RELEASE_CHILD_ENV }).pipe(
    Effect.map((result) => result.exitCode === 0)
  )

const semverPattern = /^\d+\.\d+\.\d+$/

const bumpVersion = (current: string, bump: string): string => {
  if (semverPattern.test(bump)) return bump

  const [major, minor, patch] = current.split('.').map(Number) as [number, number, number]

  switch (bump) {
    case 'patch':
      return `${major}.${minor}.${patch + 1}`
    case 'minor':
      return `${major}.${minor + 1}.0`
    case 'major':
      return `${major + 1}.0.0`
    default:
      throw new ReleaseAborted({
        message: `Invalid bump type: "${bump}". Use patch, minor, major, or X.Y.Z`,
      })
  }
}

const isGreater = (a: string, b: string): boolean => {
  const [aMaj, aMin, aPat] = a.split('.').map(Number) as [number, number, number]
  const [bMaj, bMin, bPat] = b.split('.').map(Number) as [number, number, number]
  return aMaj > bMaj || (aMaj === bMaj && (aMin > bMin || (aMin === bMin && aPat > bPat)))
}

/**
 * Record what has already been written to disk, and say so if the run dies.
 *
 * Acquired before the first mutation and released on EVERY exit path — success,
 * failure and interrupt. On success it says nothing; otherwise it names the
 * files already touched, because the tree at that moment is neither the old
 * release nor the new one and nothing else in the output would say so.
 *
 * It does not revert. See the module header for why reverting here would be the
 * more destructive choice.
 */
const mutationJournal = (touched: readonly string[]): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(Effect.void, (_, exit) =>
    Effect.sync(() => {
      if (exit._tag === 'Success' || touched.length === 0) return
      printStderr('')
      printStderr('Release did NOT complete. These files were already rewritten on disk:')
      for (const path of touched) printStderr(`  ${path}`)
      printStderr('')
      printStderr('Nothing was pushed. Inspect with `git diff` and `git log -1`, then either')
      printStderr('finish by hand or discard exactly those paths — this script will not revert')
      printStderr('them for you, because other work may be uncommitted in this tree.')
    })
  )

// ─── The program ───────────────────────────────────────────────────

const main = (): Effect.Effect<number, never, never> =>
  Effect.gen(function* () {
    if (!bumpArg) {
      return yield* new ReleaseAborted({
        message:
          'Usage: bun run release <patch|minor|major|X.Y.Z> [--dry-run] [--message "…"] ' +
          '[--closes "7,12"]',
      })
    }

    // ─── Validation ────────────────────────────────────────────────

    const currentBranch = yield* run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], GIT_TIMEOUT_MS)
    if (currentBranch !== 'main') {
      return yield* new ReleaseAborted({
        message: `Must be on main branch (currently on "${currentBranch}")`,
      })
    }

    const gitStatus = yield* run(['git', 'status', '--porcelain'], GIT_TIMEOUT_MS)
    if (gitStatus) {
      return yield* new ReleaseAborted({
        message: `Working tree is not clean. Commit or stash changes first.\n${gitStatus}`,
      })
    }

    const packageJsonPath = 'package.json'
    const packageJsonRaw = yield* Effect.tryPromise({
      try: () => readFile(packageJsonPath, 'utf-8'),
      catch: (error) =>
        new ReleaseAborted({ message: `Cannot read package.json: ${String(error)}` }),
    })
    const packageJson = JSON.parse(packageJsonRaw) as { version: string; [key: string]: unknown }
    const currentVersion = packageJson.version

    const newVersion = yield* Effect.try({
      try: () => bumpVersion(currentVersion, bumpArg),
      catch: (error) =>
        error instanceof ReleaseAborted ? error : new ReleaseAborted({ message: String(error) }),
    })

    // A resolvable ref means the tag is taken. `succeeds` rather than a
    // try/catch around a throwing call: "does this exit non-zero" is the
    // question being asked, so it should not travel as a failure.
    if (yield* succeeds(['git', 'rev-parse', `v${newVersion}`], GIT_TIMEOUT_MS)) {
      return yield* new ReleaseAborted({
        message: `Tag v${newVersion} already exists. Choose a different version.`,
      })
    }

    if (!isGreater(newVersion, currentVersion)) {
      return yield* new ReleaseAborted({
        message: `New version ${newVersion} is not greater than current version ${currentVersion}`,
      })
    }

    // ─── Summary ───────────────────────────────────────────────────

    const carried = yield* carriedNotes(newVersion)
    const releaseMessage =
      carried === null ? (customMessage ?? `Release ${newVersion}`) : '(the carried notes)'
    const today = new Date().toISOString().slice(0, 10)
    const repoUrl = 'https://github.com/sovrium/sovrium'

    console.log('')
    console.log(`  Version:   ${currentVersion} → ${newVersion}`)
    console.log(`  Message:   ${releaseMessage}`)
    if (closesArg) {
      console.log(
        `  Closes:    GitHub issues ${closesArg
          .split(',')
          .map((n: string) => `#${n.trim()}`)
          .join(', ')}`
      )
    }
    console.log(`  Date:      ${today}`)
    console.log(`  Dry run:   ${dryRun}`)
    console.log('')
    if (carried !== null) console.log(carried)

    if (dryRun) {
      console.log('Dry run — no changes will be made.')
      console.log('')
      console.log('Would:')
      console.log(`  1. Write version ${newVersion} (package.json, bun.lock, desktop/)`)
      console.log('  2. Prepend the CHANGELOG.md entry and regenerate the embedded copy')
      console.log('  3. Stamp version + Change Date (LICENSE.md, AGENTS.md)')
      console.log('  4. Refresh license-header copyright years')
      console.log(`  5. Commit: "release: ${newVersion}"`)
      console.log(`  6. Tag: v${newVersion}`)
      console.log('')
      console.log('Then you would run:')
      console.log('  git push --atomic origin main --follow-tags')
      return 0
    }

    // ─── The mutating half ─────────────────────────────────────────
    //
    // Everything below writes. It runs inside one scope, so the journal's
    // release half sees a partial run whatever kills it.

    const touched: string[] = []
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* mutationJournal(touched)

        // The operator's one line, in the changelog's own GRAMMAR: a `###` heading and
        // one bullet, flattened, because the generator that embeds the changelog refuses
        // a line it cannot read. It is public, so keep it readable by a stranger.
        const section =
          carried ??
          scrubPublicChangelog(
            `## [${newVersion}](${repoUrl}/compare/v${currentVersion}...v${newVersion})` +
              ` (${today})\n\n### Notes\n\n- ${releaseMessage.replace(/\s*\n\s*/g, ' ').trim()}\n`
          )
        yield* writeReleaseFiles({
          version: newVersion,
          section,
          date: today,
          onWrite: (path) => touched.push(path),
        })

        console.log(`Committing release: ${newVersion}…`)
        yield* stageReleaseFiles

        // Build commit message with optional issue references in footer
        const closesFooter = closesArg
          ? closesArg
              .split(',')
              .map((n) => n.trim())
              .filter(Boolean)
              .map((n) => `Closes #${n}`)
              .join('\n')
          : ''
        const commitBody = closesFooter ? `\n\n${closesFooter}` : ''
        // The message is ONE argv element, a multi-line `Closes #N` footer included.
        yield* run(['git', 'commit', '-m', `release: ${newVersion}${commitBody}`], GIT_TIMEOUT_MS)
        touched.push(`the commit "release: ${newVersion}" (already made)`)

        console.log(`Tagging v${newVersion}…`)
        yield* run(['git', 'tag', '-a', `v${newVersion}`, '-m', `v${newVersion}`], GIT_TIMEOUT_MS)
      })
    )

    // ─── Done ──────────────────────────────────────────────────────

    console.log('')
    console.log(`Release ${newVersion} prepared.`)
    console.log('')
    console.log('Push to publish:')
    console.log('  git push --atomic origin main --follow-tags')
    console.log('')
    return 0
  }).pipe(
    // Every refusal converges here and becomes an EXIT CODE, not a stack: this
    // is an operator's tool, and the thing it must say is what to do next.
    Effect.catch((error) =>
      Effect.sync(() => {
        printStderr(error._tag === 'ReleaseAborted' ? error.message : describeCommandError(error))
        return 1
      })
    ),
    Effect.provide(CommandServiceLive)
  )

if (import.meta.main) {
  process.exit(await Effect.runPromise(main()))
}
