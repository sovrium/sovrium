/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, getSessionFromCtx } from 'better-auth/api'
import { disableRefused } from '@/domain/models/app/auth/two-factor-requirement-service'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

/** The two-factor plugin's route that turns the second step off. */
const DISABLE_PATH = '/two-factor/disable'

/**
 * Refuse to turn two-step verification off while the app requires it of the
 * caller's role (`auth.twoFactor.required`).
 *
 * Runs before the plugin's own endpoint, so the second step stays on: without
 * this the requirement is one call away from being undone by the person it
 * binds. The answer is a 403 `TWO_FACTOR_REQUIRED` rather than the 404 an
 * unauthorised caller gets: the caller is the account's own signed-in owner,
 * so a 404 would hide nothing and only hide the reason. The role is the one
 * the account holds now, read with the session. A request with no session is
 * left to the endpoint, which answers it as it always did.
 */
export async function applyTwoFactorRequirementGuard(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> {
  if (ctx.path !== DISABLE_PATH) return
  const session = await getSessionFromCtx(ctx, { disableRefresh: true })
  if (!session?.user) return
  const { role } = session.user as { readonly role?: string | null }
  if (!disableRefused(authConfig, role)) return
  throw APIError.from('FORBIDDEN', {
    message: 'Two-step verification is required for this account and cannot be turned off',
    code: 'TWO_FACTOR_REQUIRED',
  })
}
