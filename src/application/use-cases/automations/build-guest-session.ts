/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID, SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

/**
 * Build a synthetic server-side session with the given actor id. Structurally
 * compatible with `UserSession`.
 *
 * `ipAddress`, `userAgent`, `impersonatedBy`, and `activeOrganizationId` use
 * explicit `null` rather than `undefined` because the `UserSession` interface
 * declares them as `string | null` (matches Better Auth's session shape).
 *
 * Centralised here so every server-side writer (automation action handlers,
 * form-submission persistence) uses the same session shape (and so the
 * `unicorn/no-null` exemption is justified in exactly one place).
 */
export const buildSyntheticSession = (userId: string): UserSession => ({
  id: 'automation',
  userId,
  token: '',
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  createdAt: new Date(),
  updatedAt: new Date(),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
})

/**
 * Build a guest session (userId = {@link GUEST_USER_ID}) for read-only / no-auth
 * automation paths. Persistence layers translate the guest id to SQL `NULL` for
 * any authorship column.
 */
export const buildGuestSession = (): UserSession => buildSyntheticSession(GUEST_USER_ID)

/**
 * Build a SYSTEM-AUTHORITY session (userId = {@link SYSTEM_USER_ID}) for
 * trusted, automation-driven record writes. Unlike the guest session, the
 * system id is a real, durable actor id that satisfies NOT-NULL authorship
 * columns rather than being normalized to NULL — so a `record/create` into a
 * table with a NOT-NULL `created-by` column succeeds, and a `record/update`
 * stamps `updated_by` with the system actor instead of silently wiping it.
 */
export const buildSystemSession = (): UserSession => buildSyntheticSession(SYSTEM_USER_ID)

/**
 * The reader the records API reads a signed-out visitor as: a guest session
 * under the visitor role, or — in an app without sign-in, where every caller is
 * alike — the `guest` placeholder the records API serves there, which holds
 * only what a table opens with `'all'`. The operator console mounted into an
 * app reads with the admin role: the host app's sign-in admitted its caller.
 */
export const buildSignedOutReader = (app: Pick<App, 'auth'>) => ({
  session: buildGuestSession(),
  role: servesMountedOperator(app)
    ? 'admin'
    : servesNoAuthVisitor(app)
      ? GUEST_USER_ID
      : SIGNED_OUT_VISITOR_ROLE,
  groups: [] as readonly string[],
})
