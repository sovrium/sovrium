/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_FLOOR } from './strategies/strategy'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The minimum password length when the `emailAndPassword` strategy does not
 * set `minPasswordLength`: the floor every app keeps.
 */
export const DEFAULT_PASSWORD_MIN_LENGTH = MIN_PASSWORD_FLOOR

/**
 * Resolved password policy applied to all sign-in / sign-up / accept-invitation
 * flows that gate on password length.
 */
export interface PasswordPolicy {
  readonly minLength: number
  readonly maxLength: number
}

/**
 * Resolve the password policy from an app's auth configuration.
 *
 * The minimum is the `minPasswordLength` configured on the `emailAndPassword`
 * strategy, or 8, held within [{@link MIN_PASSWORD_FLOOR}, {@link MAX_PASSWORD_LENGTH}]
 * (8 to 128) even when the value reaches here undecoded. The maximum is
 * {@link MAX_PASSWORD_LENGTH} (128) on every app: no option moves it. Used as the single source of truth by:
 *
 *   - Better Auth `emailAndPassword` configuration (server-side enforcement)
 *   - The `acceptInvitation` use-case validator
 *   - The `accept-invitation` SSR page's inline client-side gate
 *   - The admin create-user request hook and `sovrium admin reset-password`
 *
 * Safe to call with `undefined` — apps without an `auth` block get 8/128.
 */
export const resolvePasswordPolicy = (authConfig?: Auth): PasswordPolicy => {
  const strategy = authConfig?.strategies?.find((s) => s.type === 'emailAndPassword')
  const configured =
    strategy && 'minPasswordLength' in strategy && typeof strategy.minPasswordLength === 'number'
      ? strategy.minPasswordLength
      : DEFAULT_PASSWORD_MIN_LENGTH
  const minLength = Math.min(Math.max(configured, MIN_PASSWORD_FLOOR), MAX_PASSWORD_LENGTH)
  return { minLength, maxLength: MAX_PASSWORD_LENGTH }
}
