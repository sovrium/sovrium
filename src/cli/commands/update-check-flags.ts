/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { versionFieldOf } from '@/domain/kernel/identity/release-status'
import { terminalText } from '@/domain/kernel/sanitize/terminal-text'
import type { ValueFlagReading } from '@/cli/runtime/flag-schema'
import type { CliFailure } from '@/infrastructure/logging/cli-output'

/**
 * How `sovrium update` judges the two flags of its check, `--json` and
 * `--latest`, before anything is asked of the network. Pure: each answer is a
 * refusal to print or the value to go on with.
 */

/** The longest part of a refused `--latest` value quoted back. */
const QUOTED_MAX = 80

/**
 * Why `--json` or `--latest` without `--check` is refused, or undefined when
 * neither is given. `sovrium update` alone installs, so ignoring them would
 * install for somebody who asked to be told, and reading them as `--check`
 * would be a guess.
 */
export const refusalWithoutCheck = (flags: {
  readonly json: boolean
  readonly latest: ValueFlagReading
}): CliFailure | undefined => {
  const named = [...(flags.json ? ['--json'] : []), ...(flags.latest.given ? ['--latest'] : [])]
  if (named.length === 0) return undefined
  return {
    headline: `${named.join(' and ')} only ${named.length === 1 ? 'goes' : 'go'} with --check, so nothing was changed.`,
    guidance:
      'To read the release status, run sovrium update --check with it. To install the newest release, run sovrium update alone.',
  }
}

/** The version `--latest` names, none when the flag is absent, or why its value is refused. */
export const versionToCompare = (
  latest: ValueFlagReading
): { readonly version: string | undefined } | { readonly refusal: CliFailure } => {
  if (!latest.given) return { version: undefined }
  const version = versionFieldOf(latest.value)
  if (version !== undefined) return { version }
  const problem =
    latest.value === undefined
      ? '--latest is given no version'
      : `"${terminalText(latest.value, QUOTED_MAX)}" is not a version`
  return {
    refusal: {
      headline: `${problem}, so nothing was checked.`,
      guidance:
        'Give --latest a release such as 0.51.0, or leave it out to look the newest release up.',
    },
  }
}
