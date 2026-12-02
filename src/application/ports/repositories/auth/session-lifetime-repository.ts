/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for session-lifetime reads. */
export class SessionLifetimeDatabaseError extends Data.TaggedError('SessionLifetimeDatabaseError')<{
  readonly cause: unknown
}> {}

/** A stored session, as the session limits read it. */
export interface SessionLifetime {
  readonly id: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly impersonatedBy: string | null
  /** How it was opened: `sso:<provider id>` through a single sign-on provider. */
  readonly signInMethod: string | null
}

/**
 * `auth.session` as `auth.sessions` judges an open realtime connection's
 * session at each change it would carry.
 */
export class SessionLifetimeRepository extends Context.Service<
  SessionLifetimeRepository,
  {
    /**
     * The session `sessionId` (when it was opened, last used, and whether an
     * administrator acts through it), and whether its account holds a session
     * opened after it that is not an impersonation (one question, one row at
     * most, whatever the number of sessions the account holds), or `undefined`
     * when no such session exists.
     */
    readonly findSessionLifetime: (
      sessionId: string
    ) => Effect.Effect<
      { readonly session: SessionLifetime; readonly newerOwnSession: boolean } | undefined,
      SessionLifetimeDatabaseError
    >
  }
>()('SessionLifetimeRepository') {}
