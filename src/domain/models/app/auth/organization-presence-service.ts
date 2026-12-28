/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OrganizationReach } from './organization-reach-service'

/**
 * Who hears that a person is here, in an app serving several customer
 * organisations: whether she is online in the app, or on one of its pages. The
 * people of the organisation she works in, and staff, who see everybody; a
 * customer is not told who the staff are. Everybody hears everybody in any
 * other app. Pure.
 */

/**
 * Where what is said of a person's presence carries the organisation she works
 * in: a symbol, so it is never serialised and never reaches a reader.
 */
export const PRESENCE_ORGANIZATION: unique symbol = Symbol('sovrium.presence-organization')

/** Something said of a person's presence, with the organisation she was in. */
export interface OrganizationPresence {
  readonly [PRESENCE_ORGANIZATION]?: string | undefined
}

/**
 * What to say of a person who works in `reach`: her organisation, or nothing for
 * staff, for somebody belonging to none and in an app serving no organisations.
 */
export const presenceOrganizationOf = (
  reach: OrganizationReach | undefined
): OrganizationPresence =>
  reach?.kind === 'one' ? { [PRESENCE_ORGANIZATION]: reach.organizationId } : {}

/** Whether a reader of `reach` is told what `said` says of somebody's presence. */
export const hearsPresenceOf = (
  reach: OrganizationReach | undefined,
  said: OrganizationPresence
): boolean => {
  if (reach === undefined || reach.kind === 'neutral' || reach.kind === 'staff') return true
  return reach.kind === 'one' && said[PRESENCE_ORGANIZATION] === reach.organizationId
}
