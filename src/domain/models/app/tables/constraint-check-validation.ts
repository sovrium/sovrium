/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's `constraints[].check` and a unique rule's `where` are conditions
 * written in the formula language over the table's fields: every load rule a
 * formula field's expression passes applies, in order (the language's
 * characters, no `SELECT`, `TABLE` or `VALUES`, names that are fields of the
 * table or the engine's own columns, calls only to formula functions), the
 * first failure named. A condition breaking one is refused.
 */

import { firstForeignCharacter } from './formula-character-validation'
import { FORMULA_KEYWORDS } from './formula-keywords'
import { firstForeignCall, firstReachingWord } from './formula-reach-validation'
import { SPECIAL_FIELDS } from './table-formula-validation'

/** A bare name not called, outside text between single quotes; a double-quoted name. */
const NAME = /"((?:[^"]|"")*)"|(?<![A-Za-z0-9_.$])([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_]|\s*\()/g

/**
 * The first name a condition reads that `known` does not admit, words of the
 * formula language aside; `undefined` when every name is admitted.
 */
export const firstForeignName = (
  condition: string,
  known: (name: string) => boolean
): string | undefined =>
  [...condition.replace(/'(?:[^']|'')*'/g, "''").matchAll(NAME)]
    .map((match) => (match[1] === undefined ? (match[2] ?? '') : match[1].replace(/""/g, '"')))
    .find((name) => !known(name) && !FORMULA_KEYWORDS.has(name.toLowerCase()))

/** What a condition breaks of the formula rules, the first failure, as a clause's head. */
type ConditionFailure =
  | { readonly kind: 'character'; readonly what: string; readonly position: number }
  | { readonly kind: 'word'; readonly word: string }
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'call'; readonly name: string }

const conditionFailure = (
  condition: string,
  fieldNames: ReadonlySet<string>
): ConditionFailure | undefined => {
  const character = firstForeignCharacter(condition)
  if (character !== undefined) return { kind: 'character', ...character }
  const word = firstReachingWord(condition)
  if (word !== undefined) return { kind: 'word', word }
  const name = firstForeignName(condition, (candidate) => fieldNames.has(candidate))
  if (name !== undefined) return { kind: 'name', name }
  const called = firstForeignCall(condition)
  return called === undefined ? undefined : { kind: 'call', name: called }
}

/** A table as these rules read it. */
interface TableLike {
  readonly name: string
  readonly fields: ReadonlyArray<{ readonly name: string }>
  readonly constraints?: ReadonlyArray<{ readonly name: string; readonly check: string }>
  readonly unique?: ReadonlyArray<{
    readonly fields: ReadonlyArray<string>
    readonly where?: string | undefined
  }>
}

const namesOf = (table: TableLike): ReadonlySet<string> =>
  new Set([...table.fields.map((field) => field.name), ...SPECIAL_FIELDS])

/** The refusal of one check, or `undefined`. */
const checkSentence = (table: TableLike, name: string, check: string): string | undefined => {
  const failure = conditionFailure(check, namesOf(table))
  if (failure === undefined) return undefined
  const subject = `The check of the constraint "${name}" of table "${table.name}"`
  switch (failure.kind) {
    case 'character':
      return `${subject} holds ${failure.what} at position ${failure.position}, which a check cannot use outside text between single quotes: write it between single quotes, or remove it, instead.`
    case 'word':
      return `${subject} uses ${failure.word}, which a check cannot use: write the check with the formula's operators and functions instead.`
    case 'name':
      return `${subject} names ${failure.name}, which is not a field of the table "${table.name}": write the check over the table's fields instead.`
    case 'call':
      return `${subject} calls ${failure.name}, which is not a formula function: write the check with the formula's operators and functions instead.`
  }
}

/** The refusal of one unique rule's condition, or `undefined`. */
const uniqueWhereSentence = (
  table: TableLike,
  fields: ReadonlyArray<string>,
  where: string
): string | undefined => {
  const failure = conditionFailure(where, namesOf(table))
  if (failure === undefined) return undefined
  const subject = `The where condition of the unique rule over ${fields.join(', ')} of table "${table.name}"`
  switch (failure.kind) {
    case 'character':
      return `${subject} holds ${failure.what} at position ${failure.position}, which a condition cannot use outside text between single quotes: write it between single quotes, or remove it, instead.`
    case 'word':
      return `${subject} uses ${failure.word}, which a condition cannot use: write the condition with the formula's operators and functions instead.`
    case 'name':
      return `${subject} names ${failure.name}, which is not a field of the table "${table.name}": write the condition over the table's fields instead.`
    case 'call':
      return `${subject} calls ${failure.name}, which is not a formula function: write the condition with the formula's operators and functions instead.`
  }
}

/**
 * The first check, or condition of a unique rule, of the app that breaks the
 * formula rules; `true` when none does.
 */
export const validateConstraintChecks = (app: {
  readonly tables?: ReadonlyArray<TableLike> | undefined
}): true | string =>
  (app.tables ?? [])
    .flatMap((table) => [
      ...(table.constraints ?? []).map((constraint) =>
        checkSentence(table, constraint.name, constraint.check)
      ),
      ...(table.unique ?? []).map((rule) =>
        rule.where === undefined ? undefined : uniqueWhereSentence(table, rule.fields, rule.where)
      ),
    ])
    .find((sentence) => sentence !== undefined) ?? true
