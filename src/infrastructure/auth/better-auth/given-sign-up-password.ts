/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The password a claimed-domain sign-up that sent none runs with: random,
 * sized to the app's password length range so Better Auth's length check lets
 * the request through, and never logged, returned, mailed or kept.
 */

/** The length of a password given to a sign-up that sent none, before the app's range applies. */
const GIVEN_PASSWORD_LENGTH = 72

/** The password length range an app accepts, as Better Auth checks it. */
export interface PasswordLengthRange {
  readonly minPasswordLength?: number
  readonly maxPasswordLength?: number
}

/**
 * How long a given password is: the default length clamped into the app's
 * range, at its maximum when that is shorter, at its minimum when that is longer.
 */
export const givenPasswordLength = (range: PasswordLengthRange | undefined): number => {
  const min = range?.minPasswordLength ?? 0
  const max = range?.maxPasswordLength ?? Number.POSITIVE_INFINITY
  return Math.max(min, Math.min(max, GIVEN_PASSWORD_LENGTH))
}

/** A random password of `length` characters (base64url of CSPRNG bytes). */
const randomPassword = (length: number): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(Math.ceil((length * 3) / 4) + 3)))
    .toString('base64url')
    .slice(0, length)

/** A random password for a sign-up that sent none, within the app's password length range. */
export const givenSignUpPassword = (range: PasswordLengthRange | undefined): string =>
  randomPassword(givenPasswordLength(range))
