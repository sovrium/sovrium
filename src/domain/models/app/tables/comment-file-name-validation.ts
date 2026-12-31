/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Whether `name` holds a control character (a line break, a tab, NUL, DEL…). */
const hasControlCharacter = (name: string): boolean =>
  [...name].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f
  })

/**
 * Whether `name` cannot name a comment's file: empty, only dots, or holding a
 * control character. A path is refused by the bucket upload name check, which
 * every comment file passes after this one.
 */
export const isUnusableFileName = (name: string): boolean =>
  name.trim() === '' || /^\.+$/.test(name) || hasControlCharacter(name)
