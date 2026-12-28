/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { loadConversationTree } from '@/application/use-cases/ai/conversation-memory'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  conversationsWithheldFrom,
  type WithheldConversations,
} from '@/domain/models/app/agents/withheld-conversation-service'
import { adminPlaneNeedsPasskey } from '@/domain/models/app/auth/passkeys-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The caller's past conversations this request is not shown (`undefined`:
 * none). Her role is read only where the app requires a passkey of its
 * administrators and the request carries none, so no other request pays for it.
 */
export const conversationsWithheldHere = (
  c: Context,
  app: App | undefined
): Effect.Effect<WithheldConversations | undefined, AuthDatabaseError, AuthRepository> => {
  const session = getSessionContext(c)
  if (session === undefined || app === undefined) return Effect.undefined
  const { userId, signInMethod } = session
  if (!adminPlaneNeedsPasskey(app, signInMethod)) return Effect.undefined
  return Effect.map(getUserRole(userId, app), (role) =>
    conversationsWithheldFrom({ role, signInMethod }, app)
  )
}

/** The caller's thread, every branch; none when this request is not shown it. */
export const loadShownConversation = (
  c: Context,
  app: App | undefined,
  thread: { readonly userId: string; readonly sessionId: string }
) =>
  Effect.flatMap(conversationsWithheldHere(c, app), (withheld) =>
    loadConversationTree({ ...thread, withheld })
  )
