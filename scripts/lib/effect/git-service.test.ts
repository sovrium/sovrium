/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { CommandService, CommandSpawnError } from './command-service'
import { GitService, GitServiceLive } from './git-service'
import type { CommandOptions, CommandResult } from './command-service'
import type { GitError } from './git-service'

/**
 * A recording stand-in for `CommandService`.
 *
 * The point of these tests is WHAT GitService asks git for, and in what form.
 * A real repository would answer the questions but hide the form, and the form
 * is the point: every query is ARGV, never a string with a branch name
 * interpolated into it.
 */
const stubCommand = (
  calls: string[][],
  reply: (argv: readonly string[]) => CommandResult | 'spawn-error'
) =>
  Layer.succeed(
    CommandService,
    CommandService.of({
      spawn: (command: readonly string[], _options?: CommandOptions) => {
        calls.push([...command])
        const answer = reply(command)
        return answer === 'spawn-error'
          ? Effect.fail(new CommandSpawnError({ command: command.join(' ') }))
          : Effect.succeed(answer)
      },
      exec: () =>
        Effect.fail(
          new CommandSpawnError({
            command: 'exec',
            cause: new Error('GitService must not use the string form'),
          })
        ),
      // `start` is for a LONG-LIVED child; `GitService` runs nothing of the
      // kind, so the fake refuses it rather than pretending. A stub that
      // silently succeeded would let a future `GitService` boot a process here
      // and take the whole test suite's word that it had not.
      start: () => Effect.fail(new CommandSpawnError({ command: 'start' })),
      parallel: (commands) => Effect.all(commands, { concurrency: 'unbounded' }),
      withGitHubOutput: () => Effect.fail(new CommandSpawnError({ command: 'withGitHubOutput' })),
    })
  )

const result = (stdout: string, exitCode = 0): CommandResult => ({
  exitCode,
  stdout,
  stderr: '',
  duration: 0,
  // No signal: a `GitService` command that was KILLED is a different outcome
  // from one that exited, and these fixtures are all ordinary exits.
  signal: null,
})

const withGit = <A>(
  calls: string[][],
  reply: (argv: readonly string[]) => CommandResult | 'spawn-error',
  use: (service: GitService) => Effect.Effect<A, GitError>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(GitService, use).pipe(
      Effect.provide(GitServiceLive.pipe(Layer.provide(stubCommand(calls, reply)))),
      // `GitError` is declared on every method but is UNREACHABLE: `gitQuery`
      // logs and degrades, so nothing in this service actually fails. Dying on
      // it here means a future edit that DOES fail surfaces as a crashed test
      // rather than as a silently different value.
      Effect.orDie
    )
  )

/** The argv of the first call whose leading words match `prefix`. */
const callStartingWith = (calls: string[][], prefix: readonly string[]): string[] | undefined =>
  calls.find((call) => prefix.every((word, i) => call[i + 1] === word))

describe('GitService — every query is ARGV, never a shell string', () => {
  test('every query is a pre-split argv — no element is a command line', async () => {
    // Each word is its own argument, never ONE argument reading
    // `git rev-parse --verify --quiet main`.
    const calls: string[][] = []

    await withGit(
      calls,
      (argv) => {
        if (argv[1] === 'rev-parse' && argv[2] === '--abbrev-ref') return result('feature/x')
        if (argv[1] === 'branch') return result('  origin/main\n')
        if (argv[1] === 'merge-base') return result('abc123')
        return result('')
      },
      (git) => git.getChangedFiles('local')
    )

    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call[0]).toBe('git')
      // No element contains whitespace, which is what a spliced command line
      // would necessarily have. Refs like `abc123...HEAD` are single tokens.
      for (const part of call) {
        expect(part).not.toContain(' ')
      }
    }

    // …and the branch a query names is its OWN element.
    expect(callStartingWith(calls, ['rev-parse', '--verify'])).toEqual([
      'git',
      'rev-parse',
      '--verify',
      '--quiet',
      'main',
    ])
  })

  test('the CI fetch no longer needs `2>/dev/null || true` — the exit code carries it', async () => {
    const calls: string[][] = []

    await withGit(
      calls,
      (argv) => {
        if (argv[1] === 'branch') return result('  origin/main\n')
        // The fetch FAILS, exactly as it does on a runner with no remote.
        if (argv[1] === 'fetch') return result('', 128)
        if (argv[1] === 'merge-base') return result('abc123')
        if (argv[1] === 'diff') return result('src/a.ts\nsrc/b.ts')
        return result('')
      },
      (git) => git.getChangedFiles('ci')
    )

    const fetch = callStartingWith(calls, ['fetch'])
    expect(fetch).toEqual(['git', 'fetch', 'origin', 'main:main'])
    // No shell redirection or `||` survives anywhere in the argv.
    expect(fetch?.some((part) => part.includes('2>') || part.includes('||'))).toBe(false)
  })
})

describe('GitService — degradation is legible, not silent', () => {
  test('a failing merge-base WIDENS rather than narrows: CI falls back to HEAD~1', async () => {
    const calls: string[][] = []

    const files = await withGit(
      calls,
      (argv) => {
        if (argv[1] === 'branch') return result('  origin/main\n')
        if (argv[1] === 'merge-base') return result('', 128) // no common ancestor
        if (argv[1] === 'diff') return result('src/only.ts')
        return result('')
      },
      (git) => git.getChangedFiles('ci')
    )

    expect(files).toEqual(['src/only.ts'])
    expect(callStartingWith(calls, ['diff'])).toEqual([
      'git',
      'diff',
      '--name-only',
      'HEAD~1...HEAD',
    ])
  })

  test('git being unrunnable degrades to an empty selection instead of failing the run', async () => {
    // This service decides which E2E specs run. A broken git query must never
    // abort a quality run — but it also must not be indistinguishable from
    // "git said nothing", which is why the spawn failure is logged with its
    // cause before it degrades (E6).
    const calls: string[][] = []

    const files = await withGit(
      calls,
      () => 'spawn-error',
      (git) => git.getChangedFiles('local')
    )

    expect(files).toEqual([])
    expect(calls.length).toBeGreaterThan(0)
  })

  test('a non-zero exit is a VALUE: an absent local base falls back to the remote ref', async () => {
    // `git rev-parse --verify --quiet <ref>` exits 1 when the ref does not exist.
    // That is the EXPECTED answer, and must stay distinguishable from git failing.
    const calls: string[][] = []

    await withGit(
      calls,
      (argv) => {
        if (argv[1] === 'rev-parse' && argv[2] === '--abbrev-ref') return result('feature/x')
        if (argv[1] === 'branch') return result('  origin/main\n')
        if (argv[1] === 'rev-parse' && argv[2] === '--verify') return result('', 1)
        if (argv[1] === 'merge-base') return result('deadbeef')
        if (argv[1] === 'diff') return result('src/x.ts')
        return result('')
      },
      (git) => git.getChangedFiles('local')
    )

    const mergeBase = callStartingWith(calls, ['merge-base'])
    expect(mergeBase).toEqual(['git', 'merge-base', 'HEAD', 'origin/main'])
  })

  test('POSITIVE CONTROL: a PRESENT local base is used directly', async () => {
    // Without this, a service that always chose `origin/<branch>` would pass
    // the assertion above for the wrong reason.
    const calls: string[][] = []

    await withGit(
      calls,
      (argv) => {
        if (argv[1] === 'rev-parse' && argv[2] === '--abbrev-ref') return result('feature/x')
        if (argv[1] === 'branch') return result('  origin/main\n')
        if (argv[1] === 'rev-parse' && argv[2] === '--verify') return result('cafe1234')
        if (argv[1] === 'merge-base') return result('deadbeef')
        return result('')
      },
      (git) => git.getChangedFiles('local')
    )

    expect(callStartingWith(calls, ['merge-base'])).toEqual(['git', 'merge-base', 'HEAD', 'main'])
  })
})

describe('GitService — base branch detection', () => {
  test('prefers origin/main, falls back to origin/master, then to main', async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['  origin/main\n', 'main'],
      ['  origin/master\n', 'master'],
      ['', 'main'],
    ]

    for (const [remote, expected] of cases) {
      const calls: string[][] = []
      const branch = await withGit(
        calls,
        (argv) => (argv[1] === 'branch' ? result(remote) : result('')),
        (git) => git.getBaseBranch
      )
      expect(branch).toBe(expected)
    }
  })
})
