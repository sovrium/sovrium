/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one rule a secret an operator sets in the environment must follow
 * before the start goes on: long enough not to be guessed, and, where a
 * caller asks for it, free of whitespace.
 *
 * Whether an unset or blank value means "off" stays with each caller: some
 * treat an empty string as unset, others refuse it. A refusal names the
 * variable and the rule, never the value or its length.
 */

/** The shortest secret accepted. */
export const SECRET_MIN_LENGTH = 32

/** What a caller adds to the length rule. */
export interface SecretRuleOptions {
  /** Refuse a value holding any whitespace too. */
  readonly refuseWhitespace?: boolean
}

/** Whether a set value breaks the rule. */
export const breaksSecretRule = (value: string, options: SecretRuleOptions = {}): boolean =>
  value.length < SECRET_MIN_LENGTH || (options.refuseWhitespace === true && /\s/.test(value))

/**
 * The sentence that refuses the start for `variable`, or `undefined` when the
 * value is acceptable or not set: `<VARIABLE> must be at least 32 characters`,
 * plus `, with no spaces` when whitespace is refused.
 */
export const secretRefusal = (
  variable: string,
  value: string | undefined,
  options: SecretRuleOptions = {}
): string | undefined =>
  value === undefined || !breaksSecretRule(value, options)
    ? undefined
    : `${variable} must be at least ${SECRET_MIN_LENGTH} characters${options.refuseWhitespace === true ? ', with no spaces' : ''}`
