/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `gh` CLI as an injectable runner, for the issue-management scripts.
 *
 * Every GitHub call `scripts/dev/sync-labels.ts`, `relabel-issues.ts` and
 * `file-issue.ts` make goes through a {@link GhRunner}. The live runner spawns
 * `gh` through `CommandService`; a test passes a fake that records the argv and
 * answers from a table. That is the whole seam: no module mocking, and a test
 * can assert that a dry run issued no write at all.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { CommandServiceLive, spawn } from './effect/command-service'

export interface GhResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export class GhError extends Data.TaggedError('GhError')<{ readonly message: string }> {}

export type GhRunner = (args: readonly string[]) => Effect.Effect<GhResult, GhError>

/** `gh` subcommands that change state on GitHub. A dry run must issue none of them. */
export const isGhWrite = (args: readonly string[]): boolean => {
  const [group, verb] = args
  if (group === 'api') {
    const method = args[args.indexOf('--method') + 1]
    return args.includes('--method') && method !== undefined && method.toUpperCase() !== 'GET'
  }
  if (group === 'label') return verb === 'create' || verb === 'edit' || verb === 'delete'
  if (group === 'issue') return verb !== 'list' && verb !== 'view'
  return true
}

/** The live runner: spawns `gh`, never throws on a non-zero exit. */
export const liveGh: GhRunner = (args) =>
  spawn(['gh', ...args], { throwOnError: false, timeout: 60_000 }).pipe(
    Effect.map((result) => ({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    })),
    Effect.mapError((error) => new GhError({ message: `gh could not be run: ${String(error)}` })),
    Effect.provide(CommandServiceLive)
  )

/** Run `gh`, failing on a non-zero exit with its stderr. */
export const ghOk = (gh: GhRunner, args: readonly string[]): Effect.Effect<string, GhError> =>
  gh(args).pipe(
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.succeed(result.stdout)
        : Effect.fail(
            new GhError({
              message: `gh ${args.slice(0, 2).join(' ')} exited ${result.exitCode}: ${result.stderr.trim()}`,
            })
          )
    )
  )

/** Run `gh` and parse its stdout as JSON. */
export const ghJson = <T>(gh: GhRunner, args: readonly string[]): Effect.Effect<T, GhError> =>
  ghOk(gh, args).pipe(
    Effect.flatMap((stdout) =>
      Effect.try({
        try: () => JSON.parse(stdout) as T,
        catch: (error) =>
          new GhError({
            message: `gh ${args.slice(0, 2).join(' ')}: unparsable JSON (${String(error)})`,
          }),
      })
    )
  )

/**
 * GET every page of a REST list endpoint (`gh api --paginate --slurp`),
 * flattened. `--slurp` wraps the pages in one array, so the output stays one
 * JSON document however many pages there are.
 */
export const ghList = <T>(gh: GhRunner, path: string): Effect.Effect<readonly T[], GhError> =>
  Effect.map(
    ghJson<readonly (readonly T[])[]>(gh, [
      'api',
      `${path}${path.includes('?') ? '&' : '?'}per_page=100`,
      '--paginate',
      '--slurp',
    ]),
    (pages) => pages.flat()
  )
