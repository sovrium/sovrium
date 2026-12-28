/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a person goes once she works in another customer organisation: the page
 * she was on when it opens for her there, else the page a sign-in lands on.
 */

import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  buildEffectiveRoles,
  getUserAccessRoles,
  getUserGroups,
} from '@/application/use-cases/tables/user-groups'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import {
  landingAddress,
  samePageOrLanding,
} from '@/domain/models/app/pages/page-opened-next-service'
import type { ActiveOrganization } from './active-organization'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * `reader` as she is in an organisation of hers, whichever she works in now:
 * her groups with the role she holds there, and her roles from its own grants.
 */
const readerWorkingIn = Effect.fnUntraced(function* (
  app: App,
  reader: SessionInfo,
  { id, role }: Pick<ActiveOrganization, 'id' | 'role'>
) {
  const { userId } = reader
  const [groups, accessRoles] = yield* Effect.all([
    getUserGroups(userId),
    getUserAccessRoles(userId),
  ]).pipe(withinReach(reachOfOrganization(app, { id, holder: { userId, role } })))
  return {
    ...reader,
    groups,
    standing: { kind: 'one', id, role },
    effectiveRoles: [...buildEffectiveRoles(reader.role, groups), ...accessRoles],
  } satisfies SessionInfo
})

/**
 * The page `reader` opens next in `organization`, one she belongs to, from
 * `page`, the address she is on: that page when it names no record and opens
 * for her there, else the one a sign-in lands on. Nothing is written, so a page
 * may ask it before she chooses. `page` is a path of this app; anything else
 * answers as a page she may not open.
 */
export const pageOpenedInOrganization = Effect.fn('auth.organization-next-page')(function* (
  app: App,
  reader: SessionInfo | undefined,
  organization: Pick<ActiveOrganization, 'id' | 'role'>,
  page: string
) {
  if (reader === undefined) return landingAddress(app)
  return samePageOrLanding(app, yield* readerWorkingIn(app, reader, organization), page)
})
