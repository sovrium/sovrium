/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a value written in a rule or a filter names the reader: the ONE
 * recognition every property reads it with — a table's row rules and computed
 * fields, a page's filters, a form's choice filters — so a value that names the
 * reader on one path names her on every path, and a value written to name her
 * in a spelling the engine does not resolve is never taken for a literal.
 *
 * What a recognised spelling resolves to is the page property's
 * (`pages/current-user-ref.ts`); this file only answers "does it name her".
 */

/**
 * What marks a value as naming the reader: `$currentUser` in any letter case,
 * anywhere in the text. A value carrying it that the parser does not recognise
 * (an unknown property, a space before or after, another letter case, a
 * misspelled path) is not a literal: it was written to name the reader, and
 * comparing it as text would match rows by accident.
 */
const NAMES_CURRENT_USER = /\$currentuser/i

/** True when one value names `$currentUser`, in any spelling — recognised or not. */
export const namesCurrentUser = (value: unknown): boolean => {
  if (typeof value === 'string') return NAMES_CURRENT_USER.test(value)
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    (value as { kind: unknown }).kind === 'currentUser'
  )
}

/** True when one value, or one entry of a list, names `$currentUser` in any spelling. */
export const valueNamesCurrentUser = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(namesCurrentUser) : namesCurrentUser(value)

/**
 * Spellings of "the signed-in person" an author carries over from a template
 * language or another tool, which the engine compares as plain text: a
 * template wrapper (`{{currentUser.email}}`, `${currentUser.email}`), the name
 * without its `$` (`currentUser.email`), or a `$` name a letter or two away
 * from `currentUser` (`$curentUser.email`, `$current_user.email`). Each holds
 * the property path it names.
 */
const LOOKALIKE_SHAPES: readonly RegExp[] = [
  /^\{\{\s*currentuser\.([\w.]+)\s*\}\}$/i,
  /^\$\{\s*currentuser\.([\w.]+)\s*\}$/i,
  /^currentuser\.([\w.]+)$/i,
]

/** A `$name.path` value: the name and the path. */
const DOLLAR_NAME = /^\$([a-z_]+)\.([\w.]+)$/i

/** How many single-letter edits turn `a` into `b` (Levenshtein). */
const editDistance = (a: string, b: string): number => {
  const first = Array.from({ length: b.length + 1 }, (_, index) => index)
  const last = [...a].reduce<readonly number[]>(
    (previous, letter, row) =>
      [...b].reduce<readonly number[]>(
        (current, other, column) => [
          ...current,
          Math.min(
            (current[column] ?? 0) + 1,
            (previous[column + 1] ?? 0) + 1,
            (previous[column] ?? 0) + (letter === other ? 0 : 1)
          ),
        ],
        [row + 1]
      ),
    first
  )
  return last[b.length] ?? 0
}

/** The path a `$` name near `currentUser` names, when it is one (and not `$currentUser` itself). */
const nearMissPath = (text: string): string | undefined => {
  const match = DOLLAR_NAME.exec(text)
  if (match === null) return undefined
  const name = (match[1] ?? '').toLowerCase()
  if (name === 'currentuser') return undefined
  return editDistance(name.replaceAll('_', ''), 'currentuser') <= 2 ? match[2] : undefined
}

/**
 * The property path a value names when it reads like the signed-in person but
 * is not a `$currentUser` reference, so the engine compares it as text;
 * `undefined` for anything else (a reference, a near-`$currentUser` spelling
 * the reference check refuses, a plain value).
 */
export const currentUserLookalikePath = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || namesCurrentUser(value)) return undefined
  const text = value.trim()
  const shaped = LOOKALIKE_SHAPES.map((shape) => shape.exec(text)?.[1]).find(
    (path) => path !== undefined
  )
  return shaped ?? nearMissPath(text)
}
