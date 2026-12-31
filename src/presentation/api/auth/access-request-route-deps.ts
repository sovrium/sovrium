/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the access-request routes share: their dependencies, the services
 * their programs need, and what an approval sets off once it is recorded.
 */

import { Effect } from 'effect'
import { closeLiveConnectionsOnGrantChange } from '@/application/use-cases/auth/close-live-connections'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { Invitations } from '@/application/ports/services/invitations'
import type { LiveConnections } from '@/application/ports/services/live-connections'
import type { AccessRequestAnswer } from '@/application/use-cases/auth/access-request-settle'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { createEmailHandlers } from '@/infrastructure/auth/better-auth/email-handlers'
import type { runHandlerEffect } from '@/presentation/api/runtime/run-effect'

/** What every access-request program needs: the request's services, and the invitation services. */
export type AccessRequestRequirements =
  Effect.Services<Parameters<typeof runHandlerEffect>[1]> | Invitations

/** What the routes are built with. */
export interface AccessRequestRouteDeps {
  readonly authInstance: Readonly<ReturnType<typeof createAuthInstance>>
  readonly app: App
  readonly emailHandlers: Readonly<ReturnType<typeof createEmailHandlers>>
  readonly invitations: InvitationServices
  readonly publishSecurityEvent?:
    | ((event: {
        readonly name: string
        readonly outcome: 'success' | 'failure'
        readonly userId?: string
        readonly surface?: string
      }) => void)
    | undefined
}

/**
 * What an approval sets off once its audit entry is stored (the use-case
 * returns only then): the security event `auth.access_request.approved`, and,
 * for a role, the requester's live connections closed, as an administrator's
 * role change closes them.
 */
export const afterDecision = (
  deps: AccessRequestRouteDeps,
  answer: AccessRequestAnswer
): Effect.Effect<void, never, LiveConnections> => {
  if (answer.status !== 'decided' || answer.decision !== 'approved') return Effect.void
  deps.publishSecurityEvent?.({
    name: 'auth.access_request.approved',
    outcome: 'success',
    userId: answer.requesterId,
    surface: 'auth',
  })
  return answer.kind === 'role'
    ? Effect.asVoid(closeLiveConnectionsOnGrantChange(answer.requesterId))
    : Effect.void
}
