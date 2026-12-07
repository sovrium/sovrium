/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { Effect } from 'effect'

/**
 * The seal a signing session's cookie holds: the signer it names and when it
 * ends, sealed with a key only this server holds.
 *
 * The value names a signer, never her link token, and carries its own end, so
 * it needs no table. It is not a credential on its own: every road that reads
 * it re-reads the request and the signer.
 */
export class SigningSessionSeal extends Context.Service<
  SigningSessionSeal,
  {
    /** The sealed value naming `signerId` until `expiresAtMs`. */
    readonly seal: (signerId: string, expiresAtMs: number) => Effect.Effect<string>
    /** The signer a sealed value names while it has not ended at `nowMs`; `undefined` otherwise. */
    readonly open: (sealed: string | undefined, nowMs: number) => Effect.Effect<string | undefined>
  }
>()('SigningSessionSeal') {}
