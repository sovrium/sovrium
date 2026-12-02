/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `rejectBreachedPasswords`: whether an app checks a new password against the
 * operator's breach list, and the engine's answer when the check refuses it.
 *
 * A lookup has three outcomes, and only one lets the password through: the
 * list does not hold it. A password the list holds is refused as breached; a
 * list that cannot be read, or a service that does not answer, refuses it as
 * unchecked. Nothing fails open: an outage would otherwise switch the
 * protection off without a word.
 */

/** What a lookup said of a password. */
export type BreachVerdict = 'clear' | 'breached' | 'unavailable'

export const PASSWORD_BREACHED_CODE = 'PASSWORD_BREACHED'
export const PASSWORD_CHECK_UNAVAILABLE_CODE = 'PASSWORD_CHECK_UNAVAILABLE'

export const PASSWORD_BREACHED_SENTENCE =
  'This password has appeared in a data breach. Choose another one.'
export const PASSWORD_CHECK_UNAVAILABLE_SENTENCE =
  'We could not check this password right now. Try again in a moment.'

/** The refusal a verdict answers with, or `undefined` for a password the list does not hold. */
export const breachRefusalOf = (
  verdict: BreachVerdict
): { readonly code: string; readonly message: string } | undefined => {
  if (verdict === 'breached') {
    return { code: PASSWORD_BREACHED_CODE, message: PASSWORD_BREACHED_SENTENCE }
  }
  if (verdict === 'unavailable') {
    return { code: PASSWORD_CHECK_UNAVAILABLE_CODE, message: PASSWORD_CHECK_UNAVAILABLE_SENTENCE }
  }
  return undefined
}

/** Whether the app's email-and-password strategy checks new passwords against a breach list. */
export const rejectsBreachedPasswords = (
  auth:
    | {
        readonly strategies?: ReadonlyArray<{
          readonly type: string
          readonly rejectBreachedPasswords?: boolean | undefined
        }>
      }
    | undefined
): boolean =>
  (auth?.strategies ?? []).some(
    (strategy) => strategy.type === 'emailAndPassword' && strategy.rejectBreachedPasswords === true
  )
