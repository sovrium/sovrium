/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `text` as a search compares it: each letter without its accents, in lower
 * case. "ÉLODIE" and "Élodie" are both "elodie".
 *
 * A letter is what Unicode decomposes it to, so one that is not a letter with
 * an accent stands for itself: `œ`, `ß`, `ø` and `ł` keep their shape. Only the
 * accents of European alphabets are set aside, and only on a letter: the vowel
 * signs of Hindi or the dots of Hebrew are part of the word, and `≠` is not `=`.
 * The `ς` that ends a Greek word is the `σ` met elsewhere in it.
 */
export const plainLetters = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/(\p{L})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('ς', 'σ')

/**
 * Whether `text` spells a letter in pieces, as some files and pages give it: an
 * `e` followed by its accent where one character, `é`, would do. A search meets
 * a text stored that way only by looking for the pieces themselves.
 */
export const isWrittenInPieces = (text: string): boolean =>
  /\p{L}[\u0300-\u036f]/u.test(text) || text !== text.normalize('NFC')
