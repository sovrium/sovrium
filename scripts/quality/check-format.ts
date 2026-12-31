/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Format gate's file census (ADR-049): the half of the gate an exit code
 * cannot carry.
 *
 * `check-quality.ts` runs `bun fmt --check .` through its ordinary `runCheck`,
 * which fails on ANY non-zero exit — and that covers both of `bun fmt`'s failure
 * codes: 1 (a file needs formatting) and 2 (a syntax error, an unmatched
 * pattern, an unsupported plugin — the case in which it SKIPS files). What no
 * exit code shows is a run that checked nothing: `--check` prints "All matched
 * files use Prettier code style!" and exits 0 when an ignore rule has swallowed
 * the whole tree. So the census runs first, from `--list-files`, and an empty or
 * unlistable tree is a failure — the rule `bun check` and tsgo are held to.
 */

import * as Effect from 'effect/Effect'
import { formatDuration } from '@/infrastructure/logging/cli-output'
import { CommandService } from '../lib/effect/command-service'
import { FORMAT_CHECK_COMMAND, FORMAT_LIST_COMMAND, countListedFiles } from '../lib/format'
import { reportToolFailure } from '../lib/tool-output'
import type { LoadAwareBudget } from '../lib/load-aware-budget'
import type { CheckResult } from '../lib/quality-report'

/** What the census found: how many files the gate covers, or why it cannot say. */
type FormatCensus =
  | { readonly files: number; readonly refusal?: undefined }
  | { readonly files: 0; readonly refusal: string }

/** Judge one `bun fmt --list-files .` run. Pure. */
export const judgeFormatCensus = (listed: {
  readonly exitCode: number
  readonly stdout: string
}): FormatCensus => {
  if (listed.exitCode !== 0) {
    return {
      files: 0,
      refusal: `bun fmt --list-files exited ${listed.exitCode}: the files the gate covers could not be listed.`,
    }
  }
  const files = countListedFiles(listed.stdout)
  return files === 0
    ? {
        files: 0,
        refusal:
          'bun fmt matched no file: an ignore rule swallowed the tree, so the gate verified nothing.',
      }
    : { files }
}

/** Run the census. A spawn failure or a timeout is a refusal, never a pass. */
const formatCensus = (timeoutMs: number) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const listed = yield* cmd
      .spawn(FORMAT_LIST_COMMAND, { timeout: timeoutMs, throwOnError: false })
      .pipe(
        Effect.catchTags({
          CommandTimeoutError: () => Effect.succeed({ exitCode: -1, stdout: '' }),
          CommandSpawnError: () => Effect.succeed({ exitCode: -1, stdout: '' }),
          CommandFailedError: (e) => Effect.succeed({ exitCode: e.exitCode, stdout: e.stdout }),
        })
      )
    return judgeFormatCensus(listed)
  })

/** The step result for a refused census, reported like any failed gate. */
const refuseFormatCensus = (refusal: string, startedAt: number) =>
  Effect.gen(function* () {
    const duration = Date.now() - startedAt
    yield* reportToolFailure('Format', `Checked no files in ${formatDuration(duration)}.`, refusal)
    return { name: 'Format', success: false, duration, error: refusal } satisfies CheckResult
  })

/**
 * The whole Format step: the census, then `bun fmt --check .` through the
 * pipeline's own `runCheck` (passed in, so every gate reports alike).
 */
export const gateFormat = <E, R>(
  budget: LoadAwareBudget,
  runCheck: (
    name: string,
    command: readonly string[],
    budget: LoadAwareBudget
  ) => Effect.Effect<CheckResult, E, R>
) =>
  Effect.gen(function* () {
    const startedAt = Date.now()
    const census = yield* formatCensus(budget.ms)
    if (census.refusal !== undefined) return yield* refuseFormatCensus(census.refusal, startedAt)
    return yield* runCheck('Format', FORMAT_CHECK_COMMAND, budget)
  })
