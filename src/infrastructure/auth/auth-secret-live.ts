/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { AuthSecret } from '@/application/ports/services/auth-secret'
import { resolveAuthSecret } from './auth-secret'

/** {@link AuthSecret} over {@link resolveAuthSecret}, which memoises the derivation. */
export const AuthSecretLive = Layer.succeed(
  AuthSecret,
  AuthSecret.of({ secret: Effect.sync(resolveAuthSecret) })
)
