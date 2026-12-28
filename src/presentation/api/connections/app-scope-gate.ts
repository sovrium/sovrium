/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who reaches an `app`-scoped OAuth2 connection, the one credential the whole
 * app shares.
 *
 * Changing it (connecting, replacing, disconnecting, asking for a credential
 * request link) is an operational write: it needs the power to edit operations
 * ({@link canEditOperations}, the console's `admin-editor` tier). Reading its
 * status is an admin-plane read: any admin tier, the read-only one included
 * ({@link isAdminTier}). Both need a session opened with a passkey where the
 * app requires one for admins (`adminPlaneAdmits`), as every admin door does.
 * A key naming one customer organisation changes nothing the others work with.
 *
 * Everyone else gets the same `404` as a connection that does not exist (S1,
 * anti-enumeration). A `user`-scoped connection and a non-OAuth2 one are open
 * to any signed-in person, each reaching only their own credential.
 */

import { Effect } from 'effect'
import {
  effectiveScope,
  type ConnectionDef,
} from '@/application/use-cases/connections/connection-definition'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { canEditOperations, isAdminTier } from '@/domain/models/app'
import { adminPlaneAdmits } from '@/domain/models/app/auth/passkeys-service'
import { sharedChangeIsWithheld } from '@/presentation/api/middleware/caller-reach'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** What the caller means to do with an app-scoped connection. */
export type AppScopePower = 'edit' | 'read'

/** Whether `conn` is an OAuth2 connection whose one credential the whole app shares. */
export const isAppScopedOAuth2 = (conn: ConnectionDef | undefined): conn is ConnectionDef =>
  conn !== undefined &&
  conn.type === 'oauth2' &&
  effectiveScope(conn.props as { readonly scope?: 'app' | 'user' }) === 'app'

/**
 * Whether the account `userId`, on the session `c` carries, holds `power` over
 * an app-scoped connection: its role, a passkey session where the app requires
 * one for admins, and, to change it, no key naming one organisation.
 */
export const holdsAppScopePower = (c: Context, userId: string, app: App, power: AppScopePower) =>
  Effect.gen(function* () {
    const role = yield* getUserRole(userId, app)
    const roleAdmits = power === 'edit' ? canEditOperations(role, app) : isAdminTier(role, app)
    if (power === 'edit' && (yield* sharedChangeIsWithheld(c))) return false
    return adminPlaneAdmits(roleAdmits, app, getSessionContext(c)?.signInMethod)
  })

/**
 * `undefined` when the caller may do `power` on `conn`, or the `404` answering
 * her otherwise. Only an app-scoped OAuth2 connection is gated here.
 */
export const gateAppScope = (
  c: Context,
  app: App,
  caller: {
    readonly conn: ConnectionDef | undefined
    readonly userId: string
    readonly power: AppScopePower
  }
) =>
  Effect.gen(function* () {
    if (!isAppScopedOAuth2(caller.conn)) return undefined
    if (yield* holdsAppScopePower(c, caller.userId, app, caller.power)) return undefined
    return notFound(c, 'Connection not found')
  })
