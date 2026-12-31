/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'

/**
 * The unlock seal of a shared password (`access.password` on a form or a page).
 *
 * A visitor who typed the right password receives, in an HTTP-only cookie, the
 * moment it was issued and an HMAC over the door it opens, the password's
 * current value and that moment, keyed by a subkey of the install's root
 * secret. It therefore opens that one form or page only, cannot be forged
 * without the root secret, carries nothing a reader of the cookie could turn
 * back into the password, stops matching the moment the operator changes the
 * variable (rotation is how every visitor is revoked), and stops matching
 * once it is older than {@link UNLOCK_SEAL_MAX_AGE_SECONDS}, whatever the
 * cookie's own expiry says: a copied cookie does not open the door forever.
 */

/**
 * Domain-separation purpose of the subkey. Changing it re-keys every seal, so
 * every visitor types the password again: frozen.
 */
const UNLOCK_SEAL_PURPOSE = 'sovrium-shared-password-unlock'

/** A week: how long one typed password opens its door. */
export const UNLOCK_SEAL_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

/** Clock skew tolerated on a seal issued "in the future" (another instance's clock). */
const ISSUED_AHEAD_TOLERANCE_SECONDS = 60

let cachedKey: Buffer | undefined

/** The subkey, derived once per process (`deriveSubkey` runs scrypt). */
const unlockKey = (): Buffer => {
  if (cachedKey !== undefined) return cachedKey
  cachedKey = deriveSubkey(UNLOCK_SEAL_PURPOSE)
  return cachedKey
}

/** The current time in whole seconds. */
const nowInSeconds = (): number => Math.floor(Date.now() / 1000)

/**
 * The MAC of one seal. The three parts are JSON-encoded as one array, so no
 * door name, password or time can be shifted across a separator into another.
 */
const macOf = (door: string, password: string, issuedAt: number): string =>
  createHmac('sha256', unlockKey())
    .update(JSON.stringify([door, password, issuedAt]))
    .digest('hex')

/**
 * The seal of `door` (`form:<name>`, `page:<name>`) under `password`, issued
 * at `issuedAt` (seconds, now by default): `<issuedAt>.<hex MAC>`.
 */
export const sealSharedPasswordUnlock = (
  door: string,
  password: string,
  issuedAt: number = nowInSeconds()
): string => `${issuedAt}.${macOf(door, password, issuedAt)}`

/** Compare two strings in constant time, through their digests (equal length). */
const sameInConstantTime = (left: string, right: string): boolean =>
  timingSafeEqual(
    createHash('sha256').update(left).digest(),
    createHash('sha256').update(right).digest()
  )

/**
 * Whether a password value keeps the door shut: unset, empty or only white
 * space. Such a value is never a password, so a visitor typing the same
 * white space is refused like any wrong guess.
 */
const isBlankPassword = (expected: string): boolean => expected.trim() === ''

/**
 * Whether `supplied` is the password. A blank expected value (a variable left
 * unset, empty or holding only white space) refuses every password, that same
 * white space included.
 */
export const sharedPasswordMatches = (expected: string, supplied: string | undefined): boolean =>
  !isBlankPassword(expected) && supplied !== undefined && sameInConstantTime(expected, supplied)

/** The issue time a cookie names, when it is a whole number of seconds still inside the window. */
const liveIssueTimeOf = (cookie: string, now: number): number | undefined => {
  const issued = /^(\d{1,12})\./.exec(cookie)?.[1]
  if (issued === undefined) return undefined
  const issuedAt = Number(issued)
  const age = now - issuedAt
  return age <= UNLOCK_SEAL_MAX_AGE_SECONDS && age >= -ISSUED_AHEAD_TOLERANCE_SECONDS
    ? issuedAt
    : undefined
}

/**
 * Whether a cookie holds a live seal of `door` under the password's current
 * value: issued no more than {@link UNLOCK_SEAL_MAX_AGE_SECONDS} before `now`
 * (seconds, the current time by default).
 */
export const unlockSealMatches = (
  door: string,
  expected: string,
  cookie: string | undefined,
  now: number = nowInSeconds()
): boolean => {
  if (isBlankPassword(expected) || cookie === undefined) return false
  const issuedAt = liveIssueTimeOf(cookie, now)
  return (
    issuedAt !== undefined &&
    sameInConstantTime(sealSharedPasswordUnlock(door, expected, issuedAt), cookie)
  )
}
