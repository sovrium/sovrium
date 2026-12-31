/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The size of a step's output, measured as the dispatcher measures it: the
 * UTF-8 length of its JSON text (`SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`).
 *
 * The list steps measure what they would build BEFORE building it, piece by
 * piece, so these count without serialising a whole output: a string's JSON
 * text is counted character by character, and any other value is serialised
 * once, on its own. Pure.
 */

/* eslint-disable functional/no-expression-statements, functional/no-loop-statements, functional/no-let -- one linear count over the text, by index: a functional fold would copy the characters of a value of up to 10 MiB */

const QUOTE = 0x22
const BACKSLASH = 0x5c

/** The control characters JSON writes as a two-character escape (`\b`, `\t`, `\n`, `\f`, `\r`). */
const SHORT_ESCAPES: ReadonlySet<number> = new Set([0x08, 0x09, 0x0a, 0x0c, 0x0d])

/** The bytes one UTF-16 code unit takes in a JSON string, when it is not half of a pair. */
const unitBytes = (code: number): number => {
  if (code === QUOTE || code === BACKSLASH) return 2
  if (code < 0x20) return SHORT_ESCAPES.has(code) ? 2 : 6
  if (code < 0x80) return 1
  if (code < 0x8_00) return 2
  // A lone surrogate is written as a `\uXXXX` escape.
  return code >= 0xd8_00 && code <= 0xdf_ff ? 6 : 3
}

/** Whether the code units at `index` are a surrogate pair (4 bytes in UTF-8). */
const isPairAt = (text: string, index: number): boolean => {
  const code = text.charCodeAt(index)
  const next = text.charCodeAt(index + 1)
  return code >= 0xd8_00 && code <= 0xdb_ff && next >= 0xdc_00 && next <= 0xdf_ff
}

/** The UTF-8 length of `text` written as a JSON string, its two quotes included. */
export const jsonStringBytes = (text: string): number => {
  let bytes = 2
  let index = 0
  while (index < text.length) {
    if (isPairAt(text, index)) {
      bytes += 4
      index += 2
    } else {
      bytes += unitBytes(text.charCodeAt(index))
      index += 1
    }
  }
  return bytes
}

/** The UTF-8 length of `text`, counted without encoding it (a lone surrogate as U+FFFD, 3 bytes). */
export const utf8Bytes = (text: string): number => {
  let bytes = 0
  let index = 0
  while (index < text.length) {
    const code = text.charCodeAt(index)
    if (isPairAt(text, index)) {
      bytes += 4
      index += 2
    } else {
      bytes += code < 0x80 ? 1 : code < 0x8_00 ? 2 : 3
      index += 1
    }
  }
  return bytes
}

/* eslint-enable functional/no-expression-statements, functional/no-loop-statements, functional/no-let -- end of the count */

/**
 * The UTF-8 length of `value` written as JSON; `undefined` (written as
 * nothing) is 0. A string is counted without serialising it.
 */
export const jsonValueBytes = (value: unknown): number => {
  if (typeof value === 'string') return jsonStringBytes(value)
  const text: string | undefined = JSON.stringify(value)
  return text === undefined ? 0 : utf8Bytes(text)
}
