/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one byte range a download answers.
 *
 * A download honours a single range of the forms `bytes=a-b`, `bytes=a-` and
 * `bytes=-n`. Anything else, several ranges included, is not one valid byte
 * range: HTTP lets a server ignore such a header and send the whole file,
 * which is what a download then does. A range that starts at or past the end
 * of the file cannot be satisfied and is answered `416`.
 */

/** What a `Range` header asks of a file of a given size. */
export type ByteRangeRequest =
  /** No header, or one that is not a single valid byte range: send the whole file. */
  | { readonly kind: 'whole' }
  /** Bytes `start` to `end`, both included, within the file. */
  | { readonly kind: 'range'; readonly start: number; readonly end: number }
  /** A range that starts at or past the end of the file. */
  | { readonly kind: 'unsatisfiable' }

const WHOLE: ByteRangeRequest = { kind: 'whole' }

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/

/** A digit run as a safe integer, `undefined` when empty or too large to be one. */
const parseOffset = (digits: string): number | undefined => {
  if (digits === '') return undefined
  const value = Number(digits)
  return Number.isSafeInteger(value) ? value : undefined
}

/** A suffix range `bytes=-n`: the last `n` bytes, or the whole file when it is shorter. */
const suffixRange = (length: number | undefined, size: number): ByteRangeRequest => {
  if (length === undefined) return WHOLE
  if (length === 0 || size === 0) return { kind: 'unsatisfiable' }
  return { kind: 'range', start: Math.max(0, size - length), end: size - 1 }
}

/** A range anchored at its start, `bytes=a-b` or `bytes=a-`. */
const anchoredRange = (firstDigits: string, lastDigits: string, size: number): ByteRangeRequest => {
  const start = parseOffset(firstDigits)
  const last = lastDigits === '' ? undefined : parseOffset(lastDigits)
  const invalidEnd = lastDigits !== '' && (last === undefined || last < (start ?? 0))
  if (start === undefined || invalidEnd) return WHOLE
  if (start >= size) return { kind: 'unsatisfiable' }
  return { kind: 'range', start, end: Math.min(last ?? size - 1, size - 1) }
}

/**
 * Read a `Range` header against a file of `size` bytes.
 *
 * An end past the last byte is clamped to it, as HTTP asks; an end before the
 * start makes the header invalid, so the whole file is sent.
 */
export const parseByteRange = (header: string | undefined, size: number): ByteRangeRequest => {
  const match = SINGLE_RANGE.exec(header?.trim() ?? '')
  if (match === null) return WHOLE
  const [, firstDigits = '', lastDigits = ''] = match
  return firstDigits === ''
    ? suffixRange(parseOffset(lastDigits), size)
    : anchoredRange(firstDigits, lastDigits, size)
}

/** The `Content-Range` header of a satisfied range. */
export const contentRangeOf = (start: number, end: number, size: number): string =>
  `bytes ${String(start)}-${String(end)}/${String(size)}`

/** The `Content-Range` header of a `416`: the file's real size, no range. */
export const unsatisfiedContentRangeOf = (size: number): string => `bytes */${String(size)}`
