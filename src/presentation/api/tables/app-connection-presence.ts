/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The presence half of an app connection (`app-connection-handlers.ts`): a
 * person announced online when her first one opens and offline when her last
 * one closes, and who hears it.
 */

import { recordLastSeenProgram } from '@/application/use-cases/auth/user-presence-programs'
import {
  hearsPresenceOf,
  presenceOrganizationOf,
  type OrganizationPresence,
} from '@/domain/models/app/auth/organization-presence-service'
import { logError } from '@/infrastructure/logging/logger'
import { publishedReach } from '@/infrastructure/logging/request-effect'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type { PersonConnection } from '@/application/ports/services/online-people'
import type { App } from '@/domain/models/app'
import type { RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import type { Context } from 'hono'

/** Whose connection it is, and where her presence is said. */
export interface PresenceOwner {
  readonly c: Context
  readonly realtime: Pick<RequestRealtime, 'channels'>
  readonly app: App
  readonly userId: string
}

/**
 * Whether a connection hears that a person came online or went offline: in an
 * app serving several organisations, the people of hers only, and staff, who
 * see them all. Everyone hears everyone in any other app.
 */
export const hearsPresence = (
  owner: Pick<PresenceOwner, 'c'>,
  frame: OrganizationPresence
): boolean => hearsPresenceOf(publishedReach(owner.c), frame)

/** Announce a person online or offline to the readers shown presence. */
export const announcePresence = (
  owner: PresenceOwner,
  online: boolean,
  lastSeen: Date | undefined
): void => {
  const presence = owner.app.auth?.presence
  if (presence === undefined) return
  owner.realtime.channels.publish(
    { kind: 'app-presence', appId: owner.app.name },
    {
      type: 'user-presence',
      userId: owner.userId,
      online,
      ...(presence.lastSeen === true && { lastSeen: lastSeen?.toISOString() ?? null }),
      ...presenceOrganizationOf(publishedReach(owner.c)),
    }
  )
}

/**
 * One of her connections has closed: date her `lastSeen` first — every close,
 * so once she is offline it is the time her last connection closed, and a
 * reader who finds her offline finds that time with it — then count her out,
 * announcing her offline when it was her last.
 */
export const closeConnection = async (
  owner: PresenceOwner,
  person: PersonConnection
): Promise<void> => {
  const seen = new Date()
  if (owner.app.auth?.presence?.lastSeen === true) {
    const written = await runOnRequest(owner.c, recordLastSeenProgram(owner.userId))
    if (written._tag === 'Failure') {
      logError('[presence] last-seen write failed; she reads as never seen', written.failure)
    }
  }
  if (person.disconnect()) announcePresence(owner, false, seen)
}
