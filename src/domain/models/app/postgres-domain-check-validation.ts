/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A domain's `check` in the `postgres` block is a condition written in the
 * formula language whose only name is `VALUE`, the value being stored, in any
 * letter case. It passes the load rules a formula field's expression passes,
 * in their order, the first failure named: the language's characters, the
 * refused words (`SELECT`, `TABLE`, `VALUES`), calls only to formula
 * functions, and then no name but `VALUE`.
 *
 * A root file: it reads the `postgres` property with the formula rules of the
 * `tables` property.
 */

import { firstForeignName } from './tables/constraint-check-validation'
import { firstForeignCharacter } from './tables/formula-character-validation'
import { firstForeignCall, firstReachingWord } from './tables/formula-reach-validation'
import type { Postgres } from './postgres'

/** The refusal of one domain's check, or `undefined`. */
export const domainCheckSentence = (typeName: string, check: string): string | undefined => {
  const subject = `postgres.types: the check of the domain "${typeName}"`
  const character = firstForeignCharacter(check)
  if (character !== undefined) {
    return `${subject} holds ${character.what} at position ${character.position}, which a check cannot use outside text between single quotes.`
  }
  const word = firstReachingWord(check)
  if (word !== undefined) {
    return `${subject} uses ${word}, which a check cannot use: a domain's check compares VALUE with the formula's operators and functions.`
  }
  const called = firstForeignCall(check)
  if (called !== undefined) return `${subject} calls ${called}, which is not a formula function.`
  const name = firstForeignName(check, (candidate) => candidate.toLowerCase() === 'value')
  return name === undefined
    ? undefined
    : `${subject} names ${name}, which is not VALUE: a domain's check reads only VALUE.`
}

/** The first domain of the `postgres` block whose check is refused; `true` when none is. */
export const validatePostgresDomainChecks = (app: {
  readonly postgres?: Postgres | undefined
}): true | string =>
  (app.postgres?.types ?? [])
    .flatMap((type) =>
      type.kind === 'domain' && type.check !== undefined
        ? [domainCheckSentence(type.name, type.check)]
        : []
    )
    .find((sentence) => sentence !== undefined) ?? true
