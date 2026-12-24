/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How long a `computer/clipboard` text is, and whether it may be sent
 * ([internal ref] D3, D5). A length is counted in characters as a person reads
 * them (Unicode code points, as the desktop app counts them). The text's size
 * limit is not here: it is the one request line to the desktop app, measured
 * in bytes where the line is built ([internal ref] Revision 2, Decision A).
 */

/** The length of `text` in characters (code points). */
export const clipboardTextLength = (text: string): number => [...text].length

/** Why `text` is refused before the desktop app is asked, or `undefined` when it may be sent. */
export const clipboardTextRefusal = (text: string): string | undefined =>
  text === '' ? 'the text to put on the clipboard is empty.' : undefined
