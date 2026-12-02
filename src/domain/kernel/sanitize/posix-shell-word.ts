/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One value as one word of the POSIX shell.
 *
 * The value is written between single quotes, inside which the shell reads
 * every byte as itself: a space, a `"`, a `\`, a `$`, a backtick, a `;`, a
 * glob, a newline. A single quote cannot appear inside single quotes, so each
 * one closes the quoted part, is written escaped (`\'`) and reopens it:
 * `it's` becomes `'it'\''s'`. The empty value is the word `''`. A word the
 * shell reads this way reaches the program exactly as given, whatever it
 * holds, except a NUL, which no command line can carry: such a value is
 * refused rather than cut.
 */

/** The one character a shell word cannot carry. */
const NUL = '\u0000'

/** Whether `value` can be passed as one word: it holds no NUL character. */
export const isPosixShellWordSafe = (value: string): boolean => !value.includes(NUL)

/**
 * `value` quoted as one word for the POSIX shell, or `undefined` when it holds
 * a NUL character, which no word can carry.
 */
export const quotePosixShellWord = (value: string): string | undefined =>
  isPosixShellWordSafe(value) ? `'${value.replaceAll("'", `'\\''`)}'` : undefined
