/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { terminalText } from '@/domain/kernel/sanitize/terminal-text'
import type { UnreadArgument } from '@/cli/runtime/flag-schema'
import type { CliFailure } from '@/infrastructure/logging/cli-output'

/**
 * How `sovrium update` refuses what it was given and does not read. The command
 * replaces a binary, so it acts only on a request it understood whole: whoever
 * adds `--dry-run` or a version expects something it does not do. Pure.
 */

/** The longest part of a refused flag or word quoted back. */
const QUOTED_MAX = 80

/**
 * A flag's name alone: the letter after one dash (`-p`), or after two dashes
 * all that is a letter, a digit or a dash (`--dry-run`).
 */
const flagNameOf = (flag: string): string =>
  (/^--[\p{L}\p{N}-]*/u.exec(flag) ?? /^-.?/su.exec(flag))?.[0] ?? '-'

/** The argument as the refusal names it: a flag by its name alone, a word quoted. */
const nameOf = (unread: UnreadArgument): string => {
  if (unread.kind === 'word') return `"${terminalText(unread.word, QUOTED_MAX)}"`
  const name = terminalText(flagNameOf(unread.name), QUOTED_MAX)
  return unread.kind === 'value' ? `a value on ${name}` : name
}

/** The refusal of an unread argument; beside `--check`, exit 1 already means an update is due. */
export const refusalOfUnread = (
  unread: UnreadArgument,
  check: boolean
): CliFailure & { readonly exitCode: 1 | 3 } => ({
  headline: `sovrium update does not read ${nameOf(unread)}, so nothing was ${check ? 'checked' : 'changed'}.`,
  guidance:
    'Run sovrium update --help for the flags it reads. To see whether an update is due, run sovrium update --check.',
  exitCode: check ? 3 : 1,
})
