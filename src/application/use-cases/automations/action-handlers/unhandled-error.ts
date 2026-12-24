/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An error a code step's script never handled — thrown from a timer, or by a
 * call nobody awaited — as whoever operates the instance reads it in the
 * server's log. The run itself says the error's own message and nothing more.
 *
 * Pure, and read on both sides of the worker thread: the worker describes the
 * error, the server masks and writes it.
 */

/** Errors inside errors kept, and entries kept of any one of them. */
const MAX_DEPTH = 5
const MAX_ENTRIES = 10
/** Lines kept of one error. */
const MAX_LINES = 40

/** The text a script's error ends its step with, awaited or not; what cannot be read has none of its own. */
export const errorText = (error: unknown): string => {
  try {
    return error instanceof Error ? error.message : String(error)
  } catch {
    return 'code action failed'
  }
}

/** An `Error` of this realm or of the script's own. */
const isError = (value: unknown): value is Readonly<Error> =>
  value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'

/** Where in the script an error was thrown: the stack's frames, without the lines quoting the source. */
const framesOf = (error: Readonly<Error>): readonly string[] =>
  String(error.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at .*code-action\.js/.test(line))
    .slice(0, MAX_ENTRIES)
    .map((line) => line.trim())

/** One line per text the value holds, each as it was written: an escaped secret would not be masked. */
const linesOf = (value: unknown, label: string, depth: number): readonly string[] => {
  const prefix = label === '' ? '' : `${label}: `
  if (value === null || typeof value !== 'object' || depth >= MAX_DEPTH) {
    return [`${prefix}${typeof value === 'object' && value !== null ? '…' : errorText(value)}`]
  }
  if (!isError(value)) {
    return Object.entries(value)
      .slice(0, MAX_ENTRIES)
      .flatMap(([key, held]) => linesOf(held, label === '' ? key : `${label}.${key}`, depth + 1))
  }
  const { cause, errors } = value as { readonly cause?: unknown; readonly errors?: unknown }
  return [
    `${prefix}${value.name}: ${value.message}`,
    ...framesOf(value),
    ...(Array.isArray(errors) ? errors.slice(0, MAX_ENTRIES) : []).flatMap((inner: unknown) =>
      linesOf(inner, 'one of', depth + 1)
    ),
    ...(cause === undefined ? [] : linesOf(cause, 'cause', depth + 1)),
  ]
}

/** An error, the errors inside it, and what a thrown object holds, one text per entry. */
export const describeError = (error: unknown): readonly string[] => {
  try {
    return linesOf(error, '', 0).slice(0, MAX_LINES)
  } catch {
    return [errorText(error)]
  }
}

/** A worker's own account of its crash, without the lines quoting the script's source. */
export const withoutSourceLines = (message: string): string =>
  message
    .split('\n')
    .filter((line) => !/^\s*(\d+ \||\^\s*$)/.test(line))
    .join('\n')
    .trim()

/** The server log's text for an unhandled error, every entry of `detail` masked on its own. */
export const unhandledErrorLog = (
  automation: string,
  detail: readonly string[],
  mask: (text: string) => string
): string =>
  [
    `[code step] an error the script of '${automation}' never handled ended its step`,
    ...detail.map((line) => `  ${mask(line)}`),
  ].join('\n')
