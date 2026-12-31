/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { printableQrOrigin } from '@/domain/models/app/links/qr-origin-service'

/**
 * The origin every QR code of the instance encodes, a form's and a short
 * link's alike: its `BASE_URL`, else the address the server bound, never the
 * `Host` or `X-Forwarded-Host` a request names. `undefined` when the server
 * listens on every address with no `BASE_URL`: no code is drawn then, since
 * nobody reaches `0.0.0.0`.
 */
export const qrCodeOrigin: Effect.Effect<string | undefined, never, ServerOrigin> = Effect.gen(
  function* () {
    const origin = yield* (yield* ServerOrigin).current
    return printableQrOrigin(origin)
  }
)
