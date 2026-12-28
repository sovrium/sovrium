/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { resolveAuthSecret } from './auth-secret'

/**
 * The token in the link of an invitation to a customer organisation.
 *
 * It answers one question: did whoever holds it read the message? The person
 * who invites is given the invitation's id, so the id alone must never open an
 * account at somebody else's address. The token is an HMAC (SHA 256) of the
 * id, base64url: only this server can make one, the message is the only place
 * it is written, and nothing is stored. Whether the invitation still works is
 * read from its own row every time, so one accepted, cancelled or past its
 * date opens nothing whatever the token says.
 *
 * The key is derived (HKDF over SHA 256, its own `info` label) from the
 * server's auth secret, so a token made for this purpose proves nothing for any
 * other. A rotated auth secret ends the links already sent; the owner invites
 * again, or the person signs in with her address and accepts.
 */

/** The HKDF label of the key. Changing it ends every link already sent. */
const KEY_INFO = 'sovrium-organization-invitation-v1'

const macOf = (invitationId: string): Buffer =>
  createHmac('sha256', Buffer.from(hkdfSync('sha256', resolveAuthSecret(), '', KEY_INFO, 32)))
    .update(invitationId)
    .digest()

/** The token the message of `invitationId` carries. */
export const organizationInvitationToken = (invitationId: string): string =>
  macOf(invitationId).toString('base64url')

/** Whether `token` is the one of `invitationId`, compared in constant time. */
export const provesOrganizationInvitation = (invitationId: string, token: string): boolean => {
  const given = Buffer.from(token, 'base64url')
  const expected = macOf(invitationId)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
