/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close or erase a customer organisation from the console: the same acts as
 * the operator's commands, asked for by a person signed in, whose standing as
 * staff the route already checked.
 *
 * Two things are asked before either runs. She types the name of the
 * organisation again; one already erased has none left to type, and any name
 * is taken. And, where the app asks administrators for a passkey, she used hers
 * in the last few minutes (`asksForPasskeyAgain`): it is read from her session
 * as stored now, and only for these two acts.
 */

import { Clock, Effect } from 'effect'
import { SessionLifetimeRepository } from '@/application/ports/repositories/auth/session-lifetime-repository'
import { staffProveThemselves } from '@/domain/models/app/auth/organizations-service'
import { asksForPasskeyAgain } from '@/domain/models/app/auth/passkeys-service'
import { closeOrganization, type ClosingRoad } from './close-organization'
import { eraseOrganization } from './erase-organization'
import { organizationStanding } from './operate-organizations'
import type { App } from '@/domain/models/app'

/** What a member of staff asks for: which one, the name she typed, and the session she asks from. */
export interface StaffEnding {
  readonly organizationId: string
  readonly typedName: string
  readonly userId: string
  readonly sessionId: string
}

/** Whether she has to use her passkey before the act; nothing is read where the app asks for none. */
const passkeyIsNeeded = Effect.fnUntraced(function* (app: App, sessionId: string) {
  if (!staffProveThemselves(app)) return false
  const found = yield* (yield* SessionLifetimeRepository).findSessionLifetime(sessionId)
  return asksForPasskeyAgain(app, found?.session, yield* Clock.currentTimeMillis)
})

/** Why the act does not run yet, or `undefined` when it does. */
const heldBack = Effect.fnUntraced(function* (
  app: App,
  { organizationId, typedName, sessionId }: StaffEnding
) {
  const standing = yield* organizationStanding(organizationId)
  if (standing === undefined) return { kind: 'absent' } as const
  if (standing.name !== undefined && standing.name.trim() !== typedName.trim()) {
    return { kind: 'other-name' } as const
  }
  return (yield* passkeyIsNeeded(app, sessionId))
    ? ({ kind: 'passkey-needed' } as const)
    : undefined
})

/** Close it. One already closed answers its first date and writes nothing. */
export const closeOrganizationAsStaff = Effect.fn('auth.close-organization-as-staff')(function* <R>(
  road: ClosingRoad<R>,
  ending: StaffEnding
) {
  const held = yield* heldBack(road.app, ending)
  if (held !== undefined) return held
  const closedAt = yield* closeOrganization(road, ending.organizationId, {
    kind: 'user',
    userId: ending.userId,
  })
  return closedAt === undefined
    ? ({ kind: 'absent' } as const)
    : ({ kind: 'closed', closedAt } as const)
})

/** Erase it for good. One still open, and one something holds, say so and keep everything. */
export const eraseOrganizationAsStaff = Effect.fn('auth.erase-organization-as-staff')(function* <R>(
  road: ClosingRoad<R>,
  ending: StaffEnding
) {
  const held = yield* heldBack(road.app, ending)
  if (held !== undefined) return held
  return yield* eraseOrganization(road, ending.organizationId, {
    kind: 'user',
    userId: ending.userId,
  })
})
