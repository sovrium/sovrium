/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createAuthMiddleware } from 'better-auth/api'
import { getStrategy } from '@/domain/models/app/auth'
import {
  isSocialProviderOn,
  type SocialProviderEnv,
} from '@/domain/models/app/auth/sso/social-provider-service'
import { notFoundError } from './auth-not-found'
import type { Auth } from '@/domain/models/app/auth'
import type { BetterAuthPlugin } from 'better-auth'

/** The request a `before` hook sees: its route template and its route parameters. */
interface CallbackRequest {
  readonly path?: string | undefined
  readonly params?: unknown
}

/** The provider a social callback names, by the `/callback/:id` route's `id`. */
const callbackProviderOf = (ctx: CallbackRequest): string | undefined => {
  if (ctx.path !== '/callback/:id') return undefined
  const id = (ctx.params as { readonly id?: unknown } | undefined)?.id
  return typeof id === 'string' ? id : undefined
}

/**
 * Answer 404 on the callback of a social provider the `oauth` strategy lists
 * but that is off (`isSocialProviderOn`: its client id or secret unset, empty
 * or only spaces). Its sign-in start already answers 404, since an off
 * provider is left out of Better Auth's social providers; the callback would
 * otherwise send the browser to an error page naming a provider that the
 * instance does not serve.
 */
export function applySocialProviderOffGuard(
  ctx: CallbackRequest,
  authConfig: Auth | undefined,
  env: SocialProviderEnv = process.env
): void {
  const provider = callbackProviderOf(ctx)
  if (provider === undefined) return
  const listed = getStrategy(authConfig, 'oauth')?.providers ?? []
  if (!(listed as readonly string[]).includes(provider)) return
  if (isSocialProviderOn(provider, env)) return
  throw notFoundError()
}

/**
 * The plugin carrying {@link applySocialProviderOffGuard} on the social
 * callback, or none when the app lists no social provider.
 */
export const buildSocialProviderOffPlugin = (
  authConfig: Auth | undefined
): readonly BetterAuthPlugin[] =>
  (getStrategy(authConfig, 'oauth')?.providers ?? []).length === 0
    ? []
    : [
        {
          id: 'sovrium-social-provider-off',
          hooks: {
            before: [
              {
                matcher: (ctx) => callbackProviderOf(ctx) !== undefined,
                handler: createAuthMiddleware(async (ctx) => {
                  applySocialProviderOffGuard(ctx, authConfig)
                }),
              },
            ],
          },
        },
      ]
