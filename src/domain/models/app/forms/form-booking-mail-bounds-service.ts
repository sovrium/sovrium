/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The key the per-recipient ceiling of booking mails counts an address under.
 *
 * The address is trimmed, put in lower case, loses a trailing dot after its
 * domain and a `+tag` in its local part, so one mailbox written several ways
 * shares one allowance. Dots inside a local part are kept: dropping them is
 * one provider's rule, and would merge different people on others.
 */
export const bookingRecipientKey = (address: string): string => {
  const lowered = address.trim().toLowerCase()
  const at = lowered.lastIndexOf('@')
  if (at < 0) return lowered
  const local = lowered.slice(0, at).split('+')[0] ?? ''
  const domain = lowered.slice(at + 1).replace(/\.+$/, '')
  return `${local}@${domain}`
}
