/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator's breach list, as the boot and the password roads outside the
 * auth engine see it (`rejectBreachedPasswords`). A lookup that fails is a
 * RESULT (`unavailable`), never the effect's failure: the caller refuses the
 * password on it.
 */

import { Context, type Effect } from 'effect'
import type { BreachVerdict } from '@/domain/models/app/auth/breached-password-service'

export class BreachedPasswordList extends Context.Service<
  BreachedPasswordList,
  {
    /**
     * Why the list the environment names cannot serve (a file missing,
     * unreadable or not ordered by hash), or `undefined` when it can.
     */
    readonly fileRefusal: (
      env: Readonly<Record<string, string | undefined>>
    ) => Effect.Effect<string | undefined>
    /** Look `password` up in the list the environment names. */
    readonly check: (
      env: Readonly<Record<string, string | undefined>>,
      password: string
    ) => Effect.Effect<BreachVerdict>
    /**
     * Raise `auth.password.breached` on the running server's security event
     * stream for a password a road refused because the list holds it, with
     * the account's id when there is one; never the password or anything of it.
     */
    readonly reportBreached: (userId?: string) => Effect.Effect<void>
  }
>()('BreachedPasswordList') {}
