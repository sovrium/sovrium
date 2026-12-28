/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { membershipOf } from './active-organization'
import { standingToOpen } from './customer-organizations'
import type {
  OrganizationPagesAnswer,
  OrganizationPagesAsk,
} from '@/application/ports/services/organization-pages-reader'
import type { App } from '@/domain/models/app'

/**
 * What the pages to choose and to open an organisation show the person reading
 * them: the ones she belongs to, whether she may open one, and the name of the
 * one just closed when it was hers. Nothing is changed.
 *
 * An organisation she never belonged to, one still open and one that does not
 * exist are the same silence: `closedName` is absent.
 */
export const readOrganizationPages = Effect.fn('auth.organization-pages.read')(function* (
  app: App,
  { userId, signInMethod, closed, opening }: OrganizationPagesAsk
) {
  const repository = yield* OrganizationRepository
  const memberships = (yield* repository.listMemberships(userId)).map(membershipOf)
  const asksWhetherClosed = closed !== undefined && !memberships.some(({ id }) => id === closed)
  const former = asksWhetherClosed
    ? yield* repository.findClosedMembership(userId, closed)
    : undefined
  const nothingLeft = former !== undefined && memberships.length === 0
  const asksToOpen = opening === 'always' || (opening === 'when-none' && nothingLeft)
  const standing = asksToOpen
    ? (yield* standingToOpen(app, { userId, signInMethod }, memberships.length)).standing
    : undefined
  return {
    memberships,
    closedName: former?.name,
    opening: standing,
  } satisfies OrganizationPagesAnswer
})
