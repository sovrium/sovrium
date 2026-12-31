/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of confirming a number on a signed-in account (`phone-number.ts`,
 * `updatePhoneNumber`) that read the account before the write and answer a
 * failed write.
 */

import { APIError } from 'better-auth/api'
import { PHONE_CODES, PHONE_MESSAGES } from '@/domain/models/app/auth/phone-sign-in-service'
import { logError } from '@/infrastructure/logging/logger'
import type { ConfirmedNumberChange } from '../phone-number-notices'

/** An account row as the confirmation reads it before writing. */
interface AccountBefore {
  readonly name?: string | null
  readonly email?: string | null
  readonly language?: string | null
  readonly phoneNumber?: string | null
  readonly phoneNumberVerified?: boolean | null
}

/**
 * What the account is told of `number` confirmed on it, read from the account
 * as it was: the confirmed number it replaced, if it replaced another one.
 */
export const confirmedNumberChange = (
  userId: string,
  before: unknown,
  number: string
): ConfirmedNumberChange => {
  const previous = (before ?? {}) as AccountBefore
  const replaced =
    previous.phoneNumberVerified === true &&
    typeof previous.phoneNumber === 'string' &&
    previous.phoneNumber !== number
  return {
    userId,
    email: previous.email,
    name: previous.name,
    language: previous.language,
    formerNumber: replaced ? (previous.phoneNumber ?? undefined) : undefined,
  }
}

/**
 * The answer to a failed write of a confirmed number: `409` only when another
 * account holds the number confirmed (it was taken between the read and the
 * write); any other failure is logged without the number and answers a bare
 * `500`, never a `409`.
 */
export const failedConfirmationAnswer = async (
  error: unknown,
  holderNow: () => Promise<{ readonly id: string } | null>,
  selfId: string
): Promise<APIError> => {
  const holder = await holderNow().catch(() => null)
  if (holder !== null && holder.id !== selfId) {
    return APIError.from('CONFLICT', {
      code: PHONE_CODES.unavailable,
      message: PHONE_MESSAGES.unavailable,
    })
  }
  // The kind alone: a database error's text can carry the number.
  logError(`Confirming a phone number on an account failed (${kindOf(error)})`)
  return new APIError('INTERNAL_SERVER_ERROR')
}

/** An error's tag or class, never its text. */
const kindOf = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) return typeof error
  const tag = (error as { readonly _tag?: unknown })._tag
  return typeof tag === 'string' ? tag : error.constructor.name
}
