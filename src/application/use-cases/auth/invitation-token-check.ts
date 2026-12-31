/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InvitationTokenRepository } from '@/application/ports/repositories/auth/invitation-token-repository'

/**
 * Whether `token` still opens an invitation: a stored invitation that has not
 * expired. A read, never a mutation: the row is consumed by the acceptance,
 * which re-checks everything this checks. An empty token opens nothing and is
 * not looked up.
 */
export const isInvitationTokenOpen = Effect.fn('auth.is-invitation-token-open')(function* (
  token: string
) {
  if (token.length === 0) return false
  const repository = yield* InvitationTokenRepository
  const invitation = yield* repository.findByToken(token)
  return invitation !== undefined && invitation.expiresAt.getTime() > Date.now()
})
