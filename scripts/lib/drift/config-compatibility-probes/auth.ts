/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals under `auth` (passwords, magic links, strategies). */

import { topLevelKey, type Json, type ProbeEntry } from './shapes'

/** An app signing in through `strategies`. */
const signingInWith = (...strategies: readonly Json[]): Json => ({ auth: { strategies } })

export const AUTH_PROBES: readonly ProbeEntry[] = [
  [
    '`auth.strategies[].maxPasswordLength` (`emailAndPassword`)',
    [
      topLevelKey(
        signingInWith({ type: 'emailAndPassword', minPasswordLength: 12 }),
        signingInWith({ type: 'emailAndPassword', minPasswordLength: 12, maxPasswordLength: 64 })
      ),
    ],
  ],
  [
    '`auth.strategies[].minPasswordLength` below 8 (`emailAndPassword`)',
    [
      topLevelKey(
        signingInWith({ type: 'emailAndPassword', minPasswordLength: 8 }),
        signingInWith({ type: 'emailAndPassword', minPasswordLength: 6 })
      ),
    ],
  ],
  [
    '`auth.strategies[].expirationMinutes` (`magicLink`)',
    [
      topLevelKey(
        signingInWith({ type: 'emailAndPassword' }, { type: 'magicLink' }),
        signingInWith({ type: 'emailAndPassword' }, { type: 'magicLink', expirationMinutes: 30 })
      ),
    ],
  ],
  [
    '`auth.strategies[].codeMinutes` (`phone`)',
    [
      topLevelKey(
        signingInWith({ type: 'emailAndPassword' }, { type: 'phone', allowSignUp: true }),
        signingInWith(
          { type: 'emailAndPassword' },
          { type: 'phone', allowSignUp: true, codeMinutes: 3 }
        )
      ),
    ],
  ],
]
