/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { resolvePasswordPolicy } from '@/domain/models/app/auth/password-policy'
import { ADMIN_CREATE_USER_PATH } from './account-opening-routes'
import type { Auth } from '@/domain/models/app/auth'
import type { createAuthMiddleware } from 'better-auth/api'

/**
 * The Better Auth `before`-hook context. Re-derived here (rather than imported
 * from `auth.ts`) so this guard module has no cycle back to the instance
 * factory that consumes it — same reasoning as `avatar-url-guard.ts`.
 */
type AuthMiddlewareCtx = Parameters<typeof createAuthMiddleware>[0] extends (
  ctx: infer C
) => unknown
  ? C
  : never

/**
 * Hold an administrator creating an account to the app's password length rule
 * (Better Auth Issue #4651 workaround).
 *
 * The vendored admin plugin's `createUser` route hashes `ctx.body.password`
 * with no length check (`createUserBodySchema` declares a bare optional
 * string), whereas the sibling `set-user-password` route validates it. So the
 * rule is applied here: the minimum is the app's own `minPasswordLength`
 * (through `resolvePasswordPolicy`, the figure every other password road
 * reads), the ceiling the fixed 128. A refusal is a 400 naming the bound, and
 * the route never runs, so no account is created.
 */
export function applyAdminCreateUserPasswordGuard(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): void {
  if (ctx.path !== ADMIN_CREATE_USER_PATH) return
  const body = ctx.body as { password?: unknown } | undefined
  const password = body?.password
  if (typeof password !== 'string' || password === '') return
  const { minLength, maxLength } = resolvePasswordPolicy(authConfig)
  if (password.length < minLength) {
    throw new APIError('BAD_REQUEST', {
      message: `Password must be at least ${minLength} characters`,
    })
  }
  if (password.length > maxLength) {
    throw new APIError('BAD_REQUEST', {
      message: `Password must not exceed ${maxLength} characters`,
    })
  }
}
