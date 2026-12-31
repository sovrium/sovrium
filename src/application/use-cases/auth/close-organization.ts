/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close a customer organisation: its people, its keys and its connected
 * clients reach nothing of it from their next request on, and its records are
 * kept. Its owner closes it by typing its name, and so does staff in the
 * console; an automation serving every organisation and the operator's command
 * close it by its id.
 *
 * The runs of its automations end with it, under way or waiting: none works in
 * a closed organisation but those of an automation serving every one.
 *
 * The requests still waiting for a signature end with it too, and their records say
 * so through the writer the caller gives: the update road for a page or the
 * operator, the run's own channel for a step (`signature-request-effects.ts`).
 */

import { Clock, Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { endOrganizationRuns } from '@/application/use-cases/automations/run/end-organization-runs'
import {
  recordEndedSignings,
  signingsEndedAt,
} from '@/application/use-cases/signatures/end-organization-signings'
import { ownedOrganization } from './active-organization'
import { closeLiveConnectionsOnGrantChange } from './close-live-connections'
import { lifecycleLine, type LifecycleAuthor } from './organization-lifecycle-trail'
import type { FlowRecordWriter } from '@/application/use-cases/signatures/signature-request-effects'
import type { App } from '@/domain/models/app'

/** The app it is a customer of, and how a change of one of its records is written. */
export interface ClosingRoad<R> {
  readonly app: App
  readonly writer: FlowRecordWriter<R>
}

/** Who closes which one; `ownerId` when it takes owning it. */
interface Closing {
  readonly organizationId: string
  readonly ownerId?: string
  readonly author: LifecycleAuthor
}

/**
 * Close it with the line of it, end the pages its people hold open, then its
 * runs. What its records say of the requests it ended comes last: the sweep
 * writes what a stop in between left (`end-organization-signings.ts`).
 */
const closeOnce = Effect.fnUntraced(function* <R>(
  { app, writer }: ClosingRoad<R>,
  { organizationId, ownerId, author }: Closing
) {
  const at = new Date(yield* Clock.currentTimeMillis)
  const closed = yield* (yield* OrganizationLifecycleRepository).close({
    ...{ organizationId, ownerId, at },
    signings: signingsEndedAt(app, at.getTime()),
    line: yield* lifecycleLine('CLOSED', organizationId, author),
  })
  if (closed === 'absent') return undefined
  yield* Effect.forEach(closed.people, closeLiveConnectionsOnGrantChange, { discard: true })
  yield* endOrganizationRuns(app, organizationId)
  yield* recordEndedSignings(writer, app, { organizationId, signings: closed.signings })
  return closed.closedAt
})

/**
 * Close the one she owns, confirmed by its name typed again. An organisation
 * that does not exist, one she is not in, one already closed and one she does
 * not own are the same `absent`.
 */
export const closeOwnOrganization = Effect.fn('auth.close-own-organization')(function* <R>(
  road: ClosingRoad<R>,
  userId: string,
  organizationId: string,
  typedName: string
) {
  const membership = yield* ownedOrganization(userId, organizationId)
  if (membership === undefined) return { kind: 'absent' } as const
  if (typedName.trim() !== membership.name.trim()) return { kind: 'other-name' } as const
  const closedAt = yield* closeOnce(road, {
    organizationId,
    ownerId: userId,
    author: { kind: 'user', userId },
  })
  return closedAt === undefined
    ? ({ kind: 'absent' } as const)
    : ({ kind: 'closed', closedAt } as const)
})

/**
 * Close one with nobody asking whose it is: for an automation serving every
 * organisation, for the operator, and for staff. When it closed, or `undefined`
 * when no customer has that organisation. Closing it again answers its first
 * date.
 */
export const closeOrganization = Effect.fn('auth.close-organization')(function* <R>(
  road: ClosingRoad<R>,
  organizationId: string,
  author: LifecycleAuthor
) {
  return yield* closeOnce(road, { organizationId, author })
})
