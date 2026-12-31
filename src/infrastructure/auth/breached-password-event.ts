/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.password.breached`, the one security event a refused breached password
 * raises, on every road that refuses one: the auth library's own endpoints
 * (`breached-password-guard.ts`), an accepted invitation, the `auth/createUser`
 * automation action, `sovrium seed` and the first administrator's claim.
 *
 * Built here, once, so no road can add a field: the outcome is a failure, the
 * account's id rides when there is one, and nothing else. Never the password,
 * its hash, its prefix, or the address a sign-up typed.
 */

import type { SecurityEventPublisherShape } from '@/infrastructure/telemetry/security-events/security-event-stream'

/** Raise `auth.password.breached` on `publisher`, for `userId` when the refused password is an account's. */
export const reportBreachedPassword = (
  publisher: SecurityEventPublisherShape,
  userId?: string | undefined
): void =>
  publisher.publish({
    name: 'auth.password.breached',
    outcome: 'failure',
    ...(userId === undefined ? {} : { userId }),
    surface: 'auth',
  })
