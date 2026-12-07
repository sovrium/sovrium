/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { Effect } from 'effect'

/**
 * The instance's signing secret: the operator's `AUTH_SECRET` when set,
 * otherwise a value derived from the root secret, the one sessions and cookies
 * are signed with.
 *
 * A use-case keys a value it derives with it (an HMAC), so the value is stable
 * for the instance and cannot be guessed from outside it. The secret itself
 * never leaves the server.
 */
export class AuthSecret extends Context.Service<
  AuthSecret,
  {
    /** The secret, resolved once per process and per root secret. */
    readonly secret: Effect.Effect<string>
  }
>()('AuthSecret') {}
