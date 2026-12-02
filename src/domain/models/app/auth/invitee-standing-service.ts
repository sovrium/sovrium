/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an existing account holds that lets someone sign in to it, as the
 * invitation roads read it. Each field is one way in.
 */
export interface SignInWays {
  /** A credential account row holding a password. */
  readonly password: boolean
  /** Any linked identity other than the password one: a social provider or single sign-on. */
  readonly linkedIdentity: boolean
  /** A registered passkey. */
  readonly passkey: boolean
  /** A phone number the account confirmed by a texted code. */
  readonly confirmedPhone: boolean
  /** An address the account confirmed (a mailed link, a mailed code, a verification mail). */
  readonly confirmedAddress: boolean
}

/** The ways in, by name, for a census and a test that lists each one. */
export const SIGN_IN_WAYS: readonly (keyof SignInWays)[] = [
  'password',
  'linkedIdentity',
  'passkey',
  'confirmedPhone',
  'confirmedAddress',
]

/**
 * Whether an account can already be signed in to. An account that cannot is
 * a pending invitee, the only existing account an invitation may be issued to
 * again; every other one is onboarded and its invitation is refused.
 */
export const hasAnyWayToSignIn = (ways: SignInWays): boolean =>
  SIGN_IN_WAYS.some((way) => ways[way])

/**
 * What withdrawing an invitation (a revoke or a decline) does to its account
 * when that account has no way in of its own, read from the fact the
 * invitation row records about it:
 *
 * - `erase`: the invitation created the account (`provisioned: true`), so the
 *   account existed only to carry it and goes with it.
 * - `leave`: the account existed before it was invited (`provisioned:
 *   false`); it is left as it was, and only the invitation goes.
 * - `ban`: the row does not say (`undefined`, a row written before the fact
 *   was recorded). Nothing is erased on a guess, and an account nobody can
 *   vouch for is not left open to the ordinary sign-in roads once its
 *   invitation is gone: it is banned.
 */
export type NoWayInWithdrawal = 'erase' | 'leave' | 'ban'

export const noWayInWithdrawal = (provisioned: boolean | undefined): NoWayInWithdrawal => {
  if (provisioned === undefined) return 'ban'
  return provisioned ? 'erase' : 'leave'
}
