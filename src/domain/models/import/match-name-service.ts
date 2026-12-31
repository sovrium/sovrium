/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When two names are the same name, for an import into the app's own tables:
 * once case, accents, spaces and punctuation are set aside, and whole. `E-mail`
 * is `email`, `Sociétés` is `societes`, and `Contacts archive` is not
 * `Contacts`. A name with no letter and no digit is the same as nothing.
 *
 * Three signs belong to the name they are written in and are kept:
 *
 *  - one written tight between two digits: `Branch 1.5` is `Branch 1,5` and is
 *    not `Branch 15`, `2024-001` is not `2024001`. An underscore there is how
 *    an identifier writes a space, and is set aside;
 *  - a `+` closing a word: `Canal+` is not `Canal`;
 *  - a `#` after a single letter: `C#` is not `C`, but `Order #` is `Order`.
 */

import { nameKeyOf } from '@/domain/kernel/matching/name-key'
import { fitName, toSnakeName } from './import-names-service'

/** The signs written for one another between two digits, each with the one it stands for. */
const SAME_SIGN: readonly (readonly [signs: RegExp, sign: string])[] = [
  [/[.,]/, '.'],
  [/[\p{Pd}\u2212]/u, '-'],
  [/[/\u2044\u2215]/, '/'],
]

/** Every character that is no letter and no digit: the ones that count first, each in its group. */
const SIGNS =
  /(?<=\p{N})(?!_)([\p{P}\p{S}])(?=\p{N})|(?<=[\p{L}\p{M}\p{N}]\+*)(\+)(?!\+*[\p{L}\p{N}])|(#)(?<=(?<![\p{L}\p{M}\p{N}])\p{L}\p{M}*#)|[^\p{L}\p{N}]/gu

/**
 * The form two names are compared in; empty for a text with no letter and no
 * digit. It is {@link nameKeyOf} with every space set aside as well, and every
 * sign that is not part of the name.
 */
export const matchKeyOf = (text: string): string =>
  nameKeyOf(text).replace(SIGNS, (_, between?: string, closing?: string, sharp?: string) =>
    between === undefined
      ? (closing ?? sharp ?? '')
      : (SAME_SIGN.find(([signs]) => signs.test(between))?.[1] ?? between)
  )

/**
 * {@link matchKeyOf} with every sign set aside, so that it reads each character
 * alike wherever it stands. A database looks names up by it, and finds those of
 * one name with others: whoever asks settles them with {@link matchKeyOf}.
 */
export const matchFoldKeyOf = (text: string): string =>
  nameKeyOf(text).replace(/[^\p{L}\p{N}]/gu, '')

/** The forms of several names, the empty ones left out. */
export const matchKeysOf = (names: readonly string[]): ReadonlySet<string> =>
  new Set(names.map(matchKeyOf).filter((key) => key !== ''))

/**
 * What a table or a field of the app is named by: the names it shows, and its
 * identifier, which cannot carry a sign. {@link isNamed} reads it.
 */
export const ownNamesOf = (identifier: string, shown: readonly string[]): ReadonlySet<string> =>
  new Set([...matchKeysOf([identifier, ...shown]), identifier])

/**
 * Whether `name` is one of {@link ownNamesOf}: a name shown, or the identifier
 * it is written as, `Budget 2024-2025` being `budget_2024_2025`.
 */
export const isNamed = (own: ReadonlySet<string>, name: string): boolean => {
  const key = matchKeyOf(name)
  return key !== '' && (own.has(key) || own.has(toSnakeName(name)))
}

/**
 * The parts of a word that puts several source fields together
 * (`first name + last name`), each as it is compared, or `undefined` for a word
 * naming one field.
 */
export const joinedPartsOf = (word: string): readonly string[] | undefined => {
  if (!word.includes('+')) return undefined
  const parts = word.split('+').map(matchKeyOf)
  return parts.length > 1 && parts.every((part) => part !== '') ? parts : undefined
}

/** The name of the extra field that keeps what a field of the app could not take. */
export const keepingName = ({ name }: { readonly name: string }): string =>
  fitName(`${name}_original`, 'snake')
