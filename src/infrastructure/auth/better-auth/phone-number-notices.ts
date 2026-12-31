/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an account is told when a number is confirmed on it by its signed-in
 * owner (`plugins/phone-number.ts`, `updatePhoneNumber`):
 *
 *  - the audit log records `user.phone.confirmed`, with `replaced` when the
 *    number took the place of a confirmed one, and never a number;
 *  - the account's address, when it has one, receives a notice (added, or
 *    changed) in the reader's language, naming no number;
 *  - an account without an address that replaced a confirmed number has its
 *    FORMER number texted, through the same gateway client, so the person who
 *    held it learns the account moved.
 *
 * Neither the mail nor the text holds back the answer's outcome: a refused one
 * is logged without the address or the number, and the number stays confirmed.
 */

import { isUnreachableAddress } from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import { knownMailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { sendEmail } from '@/infrastructure/email/email-service'
import { recipientEmailWords } from '@/infrastructure/email/email-words'
import { phoneNumberNoticeEmail } from '@/infrastructure/email/phone-number-notice-email'
import { logWarning } from '@/infrastructure/logging/logger'
import { logMailFailure } from './mail-failure-log'
import { numberChangedTextFor } from './phone-text-wording'
import type { AuthHookContext } from './auth-database-hooks'
import type { PhoneTextSender } from './phone-text-sender'

/** The account a number was just confirmed on, as it was before. */
export interface ConfirmedNumberChange {
  readonly userId: string
  readonly email: string | null | undefined
  readonly name: string | null | undefined
  readonly language: string | null | undefined
  /** The confirmed number the new one replaced, if it replaced one. */
  readonly formerNumber: string | undefined
}

/** Mail the account's address that a number was added or changed. */
const mailOwner = async (
  hookContext: AuthHookContext | undefined,
  change: ConfirmedNumberChange & { readonly email: string },
  replaced: boolean
): Promise<void> => {
  const appMeta = hookContext?.appMeta
  const appName = knownMailDisplayNameOf(appMeta)
  try {
    await sendEmail({
      to: change.email,
      fromName: appName,
      ...phoneNumberNoticeEmail({
        replaced,
        appName,
        userName: change.name ?? undefined,
        words: recipientEmailWords(appMeta?.languages, change.language),
      }),
    })
  } catch (error) {
    logMailFailure('phone number notice', change.email, error)
  }
}

/** Tell the account of a number confirmed on it (see the module header). */
export const tellOfConfirmedNumber = async (
  wiring: { readonly hookContext: AuthHookContext | undefined; readonly send: PhoneTextSender },
  change: ConfirmedNumberChange
): Promise<void> => {
  const { hookContext } = wiring
  const replaced = change.formerNumber !== undefined
  await hookContext?.policies.recordPhoneNumberConfirmed(change.userId, replaced)
  const { email } = change
  if (typeof email === 'string' && !isUnreachableAddress(email)) {
    await mailOwner(hookContext, { ...change, email }, replaced)
    return
  }
  if (change.formerNumber === undefined) return
  const sent = await wiring.send(change.formerNumber, numberChangedTextFor(hookContext?.appMeta))
  if (!sent) logWarning('The notice to a replaced phone number could not be texted')
}
