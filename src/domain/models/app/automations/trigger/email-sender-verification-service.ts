/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseAuthenticationResults } from './authentication-results-service'
import { headerValues, type ReceivedEmail } from './email-message-service'

/**
 * Whether the operator's own mail server vouched for a message's sender.
 *
 * A `From` line is what the message claims, and any server on the way may add
 * an `Authentication-Results` header (RFC 8601). So the verdict is read from
 * one header only: the TOPMOST one written under the trigger's `authservId`,
 * the name the operator's server writes, which it adds above everything that
 * arrived. The sender is verified only when that header reports `dmarc=pass`
 * for the domain of `From`. No `authservId`, no header under it, any other
 * DMARC result, or a pass for another domain: not verified. The header is
 * read as RFC 8601 tokens (`authentication-results-service.ts`).
 */

/** `true` only for a DMARC pass for the sender's domain in the topmost header under `authservId`. */
export const isSenderVerified = (
  email: Pick<ReceivedEmail, 'headers' | 'from'>,
  authservId: string | undefined
): boolean => {
  if (authservId === undefined) return false
  const domain = email.from.address.split('@').at(-1)?.toLowerCase() ?? ''
  if (domain === '') return false
  const ours = headerValues(email, 'authentication-results')
    .map(parseAuthenticationResults)
    .find((header) => header.authservId === authservId.toLowerCase())
  // Only the dmarc result's own `header.from` counts: never a value, a comment or another method.
  return (
    ours?.results.some(
      (result) =>
        result.method === 'dmarc' &&
        result.result === 'pass' &&
        result.properties['header.from']?.toLowerCase() === domain
    ) ?? false
  )
}
