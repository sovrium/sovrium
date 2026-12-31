/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE guard where mail leaves the engine: no address on the reserved
 * `.invalid` domain is ever mailed, so neither is the placeholder a guest, a
 * phone or a wallet account holds in its address column.
 *
 * Every message the engine sends goes through `deliver` (`email-service.ts`):
 * a verification, a reset, a sign-in link or code, an invitation, an approval
 * or access-request mail, a security notice, a digest, an automation's
 * `email` step. A guest account has no address; the store keeps a placeholder
 * on the reserved `.invalid` domain in its address column, and a road that
 * finds the account by id or by that value would otherwise address it. Here
 * each such recipient is dropped, and a message left with nobody to reach is
 * not sent at all.
 */

import { isPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import type { SendMailOptions } from './nodemailer'

type Recipients = SendMailOptions['to']

/** The address a recipient entry names, whatever its form. */
const addressOf = (entry: unknown): unknown => {
  if (typeof entry === 'string') {
    const bracketed = /<([^>]+)>/.exec(entry)
    return (bracketed?.[1] ?? entry).trim()
  }
  return typeof entry === 'object' && entry !== null
    ? (entry as { readonly address?: unknown }).address
    : entry
}

/** The recipients of one header without the guest placeholders; `undefined` when none is left. */
const reachable = (recipients: Recipients): Recipients => {
  if (recipients === undefined || recipients === null) return recipients
  const entries: readonly unknown[] = Array.isArray(recipients)
    ? recipients
    : typeof recipients === 'string'
      ? recipients.split(',').filter((entry) => entry.trim() !== '')
      : [recipients]
  const kept = entries.filter((entry) => !isPlaceholderAddress(addressOf(entry)))
  if (kept.length === entries.length) return recipients
  return kept.length === 0 ? undefined : (kept as Recipients)
}

/** Whether a header names anyone. */
const namesAnyone = (recipients: Recipients): boolean =>
  recipients !== undefined &&
  recipients !== null &&
  (!Array.isArray(recipients) || recipients.length > 0) &&
  recipients !== ''

/**
 * `options` without any guest placeholder among its recipients, or `undefined`
 * when the message would reach nobody once they are dropped.
 */
export const withoutGuestRecipients = (
  options: Readonly<SendMailOptions>
): Readonly<SendMailOptions> | undefined => {
  const to = reachable(options.to)
  const cc = reachable(options.cc)
  const bcc = reachable(options.bcc)
  if (to === options.to && cc === options.cc && bcc === options.bcc) return options
  if (![to, cc, bcc].some(namesAnyone)) return undefined
  return { ...options, to, cc, bcc }
}
