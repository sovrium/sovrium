/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { administratorAdmits } from '@/domain/models/app/auth/passkeys-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { Context } from 'hono'

/**
 * Whether this request's caller, whose account holds `role`, administers the
 * app here. The one question a route only an administrator may use asks: it
 * reads how the session was opened off the request, so an app that requires a
 * passkey of its administrators (`auth.passkeys.requireForAdmin`) requires it at
 * every such route, and an API key opens none of them.
 *
 * Not for what a role grants on the app's own records, files or automations:
 * ask `isAdminEquivalent` there.
 */
export const callerAdministers = (
  c: Context,
  role: string | undefined,
  app: AdminRoleResolvable
): boolean => administratorAdmits({ role, signInMethod: getSessionContext(c)?.signInMethod }, app)
