/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'
import { terminalLine } from '@/domain/kernel/sanitize/terminal-text'

/**
 * A condition that stops `sovrium restore` with nothing restored. `reason` is
 * the clause the CLI completes with "— nothing was restored."
 */
export class RestoreRefusal extends Data.TaggedError('RestoreRefusal')<{
  readonly reason: string
  readonly guidance: string
  /** What a failed step reported, line by line, when there is something to show. */
  readonly detail?: readonly string[]
}> {}

/** A {@link RestoreRefusal}, with `detail` only when there is some. */
export const restoreRefusal = (
  reason: string,
  guidance: string,
  detail?: readonly string[]
): Readonly<RestoreRefusal> =>
  new RestoreRefusal({ reason, guidance, ...(detail === undefined ? {} : { detail }) })

/**
 * A restore that stopped after something may have changed. `headline` is a whole
 * sentence without its full stop, and `guidance` says what is where.
 */
export class RestoreStopped extends Data.TaggedError('RestoreStopped')<{
  readonly headline: string
  readonly guidance: string
  readonly detail: readonly string[]
}> {}

/** The {@link RestoreStopped} of a step that failed. */
export const restoreStopped = (
  headline: string,
  guidance: string,
  detail: readonly string[]
): Readonly<RestoreStopped> => new RestoreStopped({ headline, guidance, detail })

/** Whether the system refused an operation on a file: its message is one line that quotes the path. */
const isFileError = (cause: unknown): boolean =>
  cause instanceof Error && 'syscall' in cause && 'code' in cause

/**
 * What a failure says, as the detail lines of a refusal. A file error quotes a
 * path a backup may have named, so a line break in it is shown and never taken;
 * what a tool printed keeps its own lines.
 */
export const causeLines = (cause: unknown): readonly string[] => {
  const message = cause instanceof Error ? cause.message : String(cause)
  return isFileError(cause) ? [terminalLine(message)] : message.split('\n')
}
