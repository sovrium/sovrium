/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Erase a closed customer organisation for good, for an automation serving
 * every organisation, for the operator and for staff in the console; an open
 * one is refused. The records the law keeps stay for staff until their date.
 *
 * What the closing still owes those records (`cancelled`, of a request it ended)
 * is written first: once the erasure has begun, nothing changes them any more.
 */

import { Clock, Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { catchUpEndedSignings } from '@/application/use-cases/signatures/end-organization-signings'
import { lifecycleLine, type LifecycleAuthor } from './organization-lifecycle-trail'
import type { ClosingRoad } from './close-organization'

/**
 * Delete what one closed organisation holds. `absent` when no customer has it,
 * `open` when it must be closed first, `held` when records of other
 * organisations must link to its own, nothing deleted; erasing one already erased succeeds and
 * writes no second line.
 */
export const eraseOrganization = Effect.fn('auth.erase-organization')(function* <R>(
  { app, writer }: ClosingRoad<R>,
  organizationId: string,
  author: LifecycleAuthor
) {
  yield* catchUpEndedSignings(writer, app, organizationId)
  return yield* (yield* OrganizationLifecycleRepository).erase({
    organizationId,
    app,
    at: new Date(yield* Clock.currentTimeMillis),
    line: yield* lifecycleLine('ERASED', organizationId, author),
  })
})
