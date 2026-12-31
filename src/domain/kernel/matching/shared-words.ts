/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field a column most likely is, by the words the two names share: the last
 * resort of an import, once no name, label or listed word says it, and what a
 * paste goes by.
 */

/** The form a header and a field name are compared in: no accents, no case, no outer space. */
const plainText = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** The words of a name: `Email Address` is `email` and `address`, `Numéro` is `numero`. */
const wordsOf = (name: string): readonly string[] =>
  plainText(name)
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '')

/**
 * The field sharing the most words with `header`: `Email Address` is `email`,
 * and `Twitter Handle` is none of `name` and `email`. Of two that share as
 * many, the first in the alphabet.
 */
export const guessBySharedWords = (
  header: string,
  fields: readonly string[]
): string | undefined => {
  const words = new Set(wordsOf(header))
  if (words.size === 0) return undefined
  return fields.reduce<{ readonly field?: string; readonly shared: number }>(
    (best, field) => {
      const shared = wordsOf(field).filter((word) => words.has(word)).length
      const isBetter =
        shared > best.shared ||
        (shared > 0 &&
          shared === best.shared &&
          best.field !== undefined &&
          field.localeCompare(best.field) < 0)
      return isBetter ? { field, shared } : best
    },
    { shared: 0 }
  ).field
}

/** The field a column header names: by its name, else by the words they share. */
export const matchHeaderToField = (
  header: string,
  fields: readonly string[]
): string | undefined => {
  const named = plainText(header)
  if (named === '') return undefined
  return fields.find((field) => plainText(field) === named) ?? guessBySharedWords(header, fields)
}
