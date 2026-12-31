/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { SessionLifetimeRepository } from '@/application/ports/repositories/auth/session-lifetime-repository'
import { sessionEnded, type SessionLimits } from '@/domain/models/app/auth/session-limits-service'
import type { SessionLifetimeDatabaseError } from '@/application/ports/repositories/auth/session-lifetime-repository'

/**
 * Whether the session `sessionId` still stands under the app's session
 * limits, read fresh: it exists, neither timeout has ended it, and, with one
 * session per account, no newer session of its account replaced it. The same
 * judgement the auth library's session read makes (`session-limits-service`),
 * for an open realtime connection, whose own traffic is not a use: it is
 * judged at each change it would carry. A failed read FAILS, so the caller
 * closes the connection rather than carry a change for a session it could not
 * judge.
 */
export const sessionStandsUnderLimits = (
  sessionId: string,
  limits: SessionLimits
): Effect.Effect<boolean, SessionLifetimeDatabaseError, SessionLifetimeRepository> =>
  Effect.gen(function* () {
    const repo = yield* SessionLifetimeRepository
    const found = yield* repo.findSessionLifetime(sessionId)
    if (found === undefined) return false
    return !sessionEnded(limits, found.session, found.newerOwnSession, Date.now())
  }).pipe(Effect.withSpan('auth.session-stands-under-limits'))
