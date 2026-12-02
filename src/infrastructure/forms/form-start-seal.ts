/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'

/**
 * The signed start of a timed form (`availability.timeLimit`).
 *
 * The form page carries `<started>.<mac>`: the instant the respondent's clock
 * counts from, in milliseconds, and an HMAC-SHA256 keyed by a subkey of the
 * install's root secret (never `AUTH_SECRET` itself) over the JSON array
 * `[version, form name, started, account]`, where `account` is the signed-in
 * respondent's user id, or `''` for a visitor who is not signed in. The page's
 * script sends it back in the `X-Sovrium-Form-Started` request header (never a
 * cookie, so it holds in a frame of another site), and the server reads it to
 * judge whether time is up.
 *
 * What the MAC makes impossible without the root secret: moving the start
 * later (more time), carrying a start from one form to another, and carrying a
 * signed-in respondent's start to another account or to a signed-out request.
 * A start dated after the server's own clock (beyond a small skew) is refused.
 * What it does not prevent, by design: a visitor who is not signed in reloads
 * the page for a fresh start; a signed-in respondent's start is kept on the
 * server, so a reload gives her the start she already had.
 */

/** Domain-separation purpose of the subkey. Changing it voids every start in flight: frozen. */
const FORM_START_PURPOSE = 'sovrium-form-time-limit-start'

/** The layout of the signed message; bumped if the array ever changes shape. */
const SEAL_VERSION = 1

/** A start this far after the server's clock is still read (another instance's clock). */
const ISSUED_AHEAD_TOLERANCE_MS = 5000

let cachedKey: Buffer | undefined

/** The subkey, derived once per process (`deriveSubkey` runs scrypt). */
const startKey = (): Buffer => {
  if (cachedKey !== undefined) return cachedKey
  cachedKey = deriveSubkey(FORM_START_PURPOSE)
  return cachedKey
}

const macOf = (formName: string, startedAt: number, account: string): Buffer =>
  createHmac('sha256', startKey())
    .update(JSON.stringify([SEAL_VERSION, formName, startedAt, account]))
    .digest()

/** The signed start of `formName` for `account` (`''` when not signed in), counted from `startedAt` (ms). */
export const sealFormStart = (formName: string, startedAt: number, account: string): string =>
  `${startedAt}.${macOf(formName, startedAt, account).toString('base64url')}`

/**
 * The start a header names, when it is a seal of `formName` for `account`
 * issued no later than `now` (plus a small skew); `undefined` for anything
 * else: absent, malformed, forged, of another form or another account.
 */
export const readFormStart = (
  header: string | undefined,
  binding: { readonly formName: string; readonly account: string; readonly now: number }
): number | undefined => {
  const match = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(header?.trim() ?? '')
  if (match === null) return undefined
  const startedAt = Number(match[1])
  if (startedAt > binding.now + ISSUED_AHEAD_TOLERANCE_MS) return undefined
  const supplied = Buffer.from(match[2] ?? '', 'base64url')
  const expected = macOf(binding.formName, startedAt, binding.account)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
    ? startedAt
    : undefined
}
