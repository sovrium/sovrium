/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name of a flag, out of the token it was typed in, for a message that
 * names it. The name is what the person needs to correct; whatever follows it
 * is not repeated.
 *
 * After two dashes the name is the letters, digits, dashes and underscores that
 * follow. After one dash it is the first letter, with `…` when more was typed.
 */
export const flagNameOf = (token: string): string => {
  if (token.startsWith('--')) return /^[-\p{L}\p{N}_]+/u.exec(token)?.[0] ?? '--'
  const name = /^-[\p{L}\p{N}]?/u.exec(token)?.[0] ?? '-'
  return name === token ? name : `${name}…`
}
