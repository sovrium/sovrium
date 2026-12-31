/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Text from outside the process, made safe to print in a terminal or a log
 * line. Pure.
 */

/**
 * The characters a terminal may act on or that hide what a line says: C0
 * controls (escape, carriage return and line feed included), DEL, C1 controls,
 * every character of the Unicode format category (zero-width spaces,
 * bidirectional overrides, the byte-order mark), the line and paragraph
 * separators, and a lone surrogate, which is no character and which
 * `encodeURIComponent` throws on.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}\p{Cs}]/gu

const escapeOf = (character: string): string => {
  const code = character.codePointAt(0) ?? 0
  return code <= 0xff
    ? `\\x${code.toString(16).padStart(2, '0')}`
    : `\\u${code.toString(16).padStart(4, '0')}`
}

/**
 * `text` on one line, as a terminal is given it: every invisible character
 * written as a visible escape (`\x1b`, `\u202e`), so a value read from the
 * network can never move the cursor, recolour the screen, clear it, reverse a
 * line or forge a line of its own; then cut to `maxLength` characters, an
 * ellipsis marking the cut.
 */
export const terminalText = (text: string, maxLength: number): string => {
  const visible = text.replace(INVISIBLE_CHARACTERS, escapeOf)
  const characters = [...visible]
  return characters.length <= maxLength
    ? visible
    : `${characters.slice(0, Math.max(0, maxLength - 1)).join('')}…`
}

/** The longest path or name of a source drawn whole, in characters. */
const MAX_NAME = 200

/** The most paths named one by one; the rest are counted. */
const MAX_NAMED = 10

/** A name a source gives (an app, an automation, a version), as one harmless word of a line. */
export const terminalName = (name: string): string => terminalText(name, MAX_NAME)

/**
 * A path a source gives, as one harmless word of a line: a very long one is cut
 * at its front, where the file's own name still shows.
 */
export const terminalPath = (path: string): string => {
  const characters = [...terminalLine(path)]
  return characters.length <= MAX_NAME
    ? characters.join('')
    : `…${characters.slice(1 - MAX_NAME).join('')}`
}

/** `a`, `a and b`, `a, b and c`. */
const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** Several paths a source gives, each once and in the same order every time, for one sentence. */
export const terminalPathList = (paths: readonly string[]): string => {
  const sorted = [...new Set(paths)].toSorted()
  const named = sorted.slice(0, MAX_NAMED).map(terminalPath)
  const more = sorted.length - named.length
  return listed(more > 0 ? [...named, `${more} more`] : named)
}

/** A message that has one line, line breaks shown like every other invisible character. */
export const terminalLine = (message: string): string =>
  terminalText(message, Number.MAX_SAFE_INTEGER)

/** A message of several lines, its own line breaks kept and every other invisible character shown. */
export const terminalLines = (message: string): string =>
  message.split('\n').map(terminalLine).join('\n')
