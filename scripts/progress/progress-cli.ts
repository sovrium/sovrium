/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command line and the verdict of `bun run progress`, split out of
 * `check-progress.ts` (frozen at its physical-line ceiling) so each decision
 * is a pure function with a test.
 *
 * Two decisions it holds:
 *
 *   - An unknown flag is refused with exit 2 before anything runs, the way
 *     `bun run quality` refuses it (`scripts/lib/quality-cli.ts`): ignored,
 *     `--stict` would run NON-strict and report green.
 *   - A throw inside user-story validation is an ERROR, or a crash would read as
 *     a pass. Only `ENOENT` (a fixture tree lacking a directory the validator
 *     reads) is a skip, and it counts as a WARNING, so `--strict` fails on it.
 */

import { unknownQualityFlags } from '../lib/quality-cli'

/** Every flag `check-progress.ts` reads. `--filter=` takes a value. */
export const PROGRESS_FLAGS: readonly string[] = [
  '--filter',
  '--fixme',
  '--verify-progress',
  '--update-stories',
  '--sync-criteria',
  '--sync-criteria-all',
  '--strict',
  '--no-error',
  '--skip-stories',
  '--skip-schema',
  '--skip-regression-placeholders',
  '--skip-anti-enumeration',
  '--refreeze-docs-coverage',
  '--refreeze-regression-split',
]

/** Flag-shaped arguments `bun run progress` does not accept (`--filter=<x>` is accepted). */
export const unknownProgressFlags = (args: readonly string[]): readonly string[] =>
  unknownQualityFlags(
    args.map((arg) => (/^--filter=.+/.test(arg) ? FILTER_WITH_VALUE : arg)),
    new Set([...PROGRESS_FLAGS.filter((flag) => flag !== '--filter'), FILTER_WITH_VALUE])
  ).map((flag) => (flag.startsWith('--filter') ? '--filter (needs =<pattern>)' : flag))

/** Stand-in for `--filter=<non-empty pattern>` while checking flags. */
const FILTER_WITH_VALUE = '--filter=<pattern>'

/** The refusal for unknown flags, or `undefined` when the command line is valid. */
export const progressFlagRefusal = (args: readonly string[]): string | undefined => {
  const unknown = unknownProgressFlags(args)
  if (unknown.length === 0) return undefined
  return (
    `progress: unknown ${unknown.length === 1 ? 'flag' : 'flags'}: ${unknown.join(', ')}. ` +
    `Nothing was run. Accepted: ${PROGRESS_FLAGS.map((flag) => (flag === '--filter' ? '--filter=<pattern>' : flag)).join(', ')}`
  )
}

/** Refuse unknown flags with exit 2, before any analysis. Returns only when valid. */
export const refuseUnknownProgressFlags = (
  args: readonly string[],
  printError: (message: string) => void,
  exit: (code: number) => never = (code) => process.exit(code)
): void => {
  const refusal = progressFlagRefusal(args)
  if (refusal === undefined) return
  printError(refusal)
  exit(2)
}

/** How a throw inside user-story validation counts toward the verdict. */
export interface StoryValidationFailure {
  readonly errors: number
  readonly warnings: number
  readonly message: string
}

const isEnoent = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'

/**
 * Classify a throw from user-story validation. `ENOENT` is the fixture case
 * (a synthetic tree lacking e.g. `src/domain/models/api`): a skip, counted as
 * one warning so `--strict` still fails. Anything else is one error, so the
 * run fails: a validator that crashed has validated nothing.
 */
export const classifyStoryValidationFailure = (error: unknown): StoryValidationFailure => {
  const detail = error instanceof Error ? error.message : String(error)
  return isEnoent(error)
    ? {
        errors: 0,
        warnings: 1,
        message: `User Stories validation skipped — a path it reads is missing: ${detail}`,
      }
    : { errors: 1, warnings: 0, message: `User Stories validation crashed: ${detail}` }
}

/** The process exit code of a progress run. */
export const progressExitCode = (input: {
  readonly totalErrors: number
  readonly totalWarnings: number
  readonly strict: boolean
  readonly noError: boolean
}): 0 | 1 => {
  if (input.noError) return 0
  if (input.totalErrors > 0) return 1
  // Suggestions never gate, not even under --strict.
  return input.strict && input.totalWarnings > 0 ? 1 : 0
}
