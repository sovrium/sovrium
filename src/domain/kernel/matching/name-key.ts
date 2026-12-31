/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When two names people wrote are the same name: once letter case and accents
 * are set aside, and nothing else. `école` is `École`, and `C#` is not `C`.
 *
 * Accents are the marks of the Latin, Greek and Cyrillic alphabets. A mark that
 * makes another letter in its own script stays, so `ガス` is not `カス`.
 * Compatibility spellings of one character are one (a no-break space is a
 * space). Spaces count: whoever reads what a person typed trims it first.
 *
 * A comparison that sets more aside is built on this one, never beside it.
 */
export const nameKeyOf = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
