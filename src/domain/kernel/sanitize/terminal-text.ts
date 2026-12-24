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
 * bidirectional overrides, the byte-order mark) and the line and paragraph
 * separators.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/gu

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
