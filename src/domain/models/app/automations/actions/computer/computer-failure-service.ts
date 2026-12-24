/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `computer` family's failures ([internal ref] D2): a closed list of twelve
 * codes, and the one way a message is written.
 *
 * A message starts with its code, so a person and a model read the code
 * first, and never contains an absolute path. A failure of the family that
 * fits none of the codes is a defect, never a thirteenth code made up at the
 * call site. Pure.
 */

/** The closed list of failure codes ([internal ref] D2). */
export const COMPUTER_FAILURE_CODES = [
  'computer_unavailable',
  'computer_unsupported',
  'computer_permission_denied',
  'computer_rate_limited',
  'folder_not_bound',
  'folder_unavailable',
  'path_refused',
  'file_too_large',
  'file_type_refused',
  'file_exists',
  'file_not_found',
  'text_too_large',
] as const

export type ComputerFailureCode = (typeof COMPUTER_FAILURE_CODES)[number]

/** Whether `value` is one of the twelve codes. */
export const isComputerFailureCode = (value: unknown): value is ComputerFailureCode =>
  typeof value === 'string' && (COMPUTER_FAILURE_CODES as readonly string[]).includes(value)

/** An absolute path, POSIX or Windows, anywhere in a text. */
const ABSOLUTE_PATH = /(?:^|[\s"'(=])(?:\/(?:[^\s/"')]+\/)+[^\s"')]*|[A-Za-z]:\\[^\s"')]*)/g

/**
 * The message of a failure: `detail` starting with `code`, a code added in
 * front when it does not, and any absolute path replaced by `(a path)`. A
 * detail that is empty becomes a sentence naming the code alone.
 */
export const computerFailureMessage = (code: ComputerFailureCode, detail: string): string => {
  const scrubbed = detail.replace(ABSOLUTE_PATH, (match) => {
    const lead = /^[\s"'(=]/.test(match) ? match.charAt(0) : ''
    return `${lead}(a path)`
  })
  const text = scrubbed.trim()
  if (text === '' || text === code) return `${code}: the computer refused the operation`
  return text.startsWith(code) ? text : `${code}: ${text}`
}

/**
 * Whether a failure of `code` is worth another attempt under the step's own
 * `retry`: a desktop app that did not answer, or a limit that lifts with
 * time. A switch, a missing capability, a refused permission or a text over
 * its cap answers the same way on every try.
 */
export const isRetryableComputerFailure = (code: ComputerFailureCode): boolean =>
  code === 'computer_unavailable' || code === 'computer_rate_limited'

/** The operating system the engine runs on, as the family names it in messages. */
export const computerOsName = (platform: string): string => {
  if (platform === 'darwin') return 'macos'
  if (platform === 'win32') return 'windows'
  return platform
}
