/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  servesOrganizations,
  type OwnOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { membershipOf } from './active-organization'
import { standingToOpen } from './customer-organizations'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The organisations of the person a page is drawn for, for the block that names
 * the one she works in: ONE statement, her open memberships. The rest is what
 * her session already says: the one the page is drawn in, her role and groups in
 * the app and how she signed in. Whether she may open one is `standingToOpen`'s answer,
 * as it is for `GET /api/organizations`.
 *
 * `undefined`, and no statement, for a visitor, a guest, an API key whoever
 * holds it and whatever it names, and an app serving no organisations;
 * `undefined` too for somebody who belongs to none.
 */
export const organizationsOfPageReader = Effect.fn('auth.organizations.of-page-reader')(function* (
  app: App,
  session: SessionInfo | undefined
) {
  if (!servesOrganizations(app) || session === undefined) return undefined
  if (isGuestSession(session.userId) || session.byKey === true) return undefined
  const { userId, role: roleInApp, groups: groupsInApp, signInMethod, standing } = session
  const memberships = yield* (yield* OrganizationRepository).listMemberships(userId)
  const active = standing?.kind === 'one' ? standing.id : null
  if (memberships.length === 0) return undefined
  const organizations = memberships.map(membershipOf)
  const opener = { userId, signInMethod, roleInApp, groupsInApp }
  const opening = yield* standingToOpen(app, opener, memberships.length)
  const own: OwnOrganizations = {
    organizations,
    active: organizations.some(({ id }) => id === active) ? active : null,
    canCreate: opening.standing === 'allowed',
  }
  return own
})
