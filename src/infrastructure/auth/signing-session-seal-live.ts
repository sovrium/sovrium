/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { SigningSessionSeal } from '@/application/ports/services/signing-session-seal'
import { openSigningSessionSeal, sealSigningSession } from './signing-session-seal'

/**
 * {@link SigningSessionSeal} over the HMAC seal in `signing-session-seal.ts`,
 * keyed from the server's auth secret, which that module derives once per secret.
 */
export const SigningSessionSealLive = Layer.succeed(
  SigningSessionSeal,
  SigningSessionSeal.of({
    seal: (signerId, expiresAtMs) => Effect.sync(() => sealSigningSession(signerId, expiresAtMs)),
    open: (sealed, nowMs) => Effect.sync(() => openSigningSessionSeal(sealed, nowMs)),
  })
)
