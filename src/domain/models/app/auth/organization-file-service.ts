/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isHeldToOrganization, type OrganizationReach } from './organization-reach-service'

/**
 * Whether a caller of this reach reads a stored file filed under no
 * organisation whatever it is: staff, an automation serving every organisation,
 * the engine's own work inside one (nobody holds its reach) and an app declaring
 * none. A person, or a visitor, reads one only where something other than the
 * bucket opens it to her. Pure.
 */
export const readsFilesOfNobody = (reach: OrganizationReach): boolean =>
  !isHeldToOrganization(reach) || (reach.kind === 'one' && reach.holder === undefined)

/**
 * Whether a caller of this reach is answered for a file of `organization`
 * (`null`: nobody's). One of nobody is answered to everyone: whether it is
 * handed to a person is for the caller to ask ({@link readsFilesOfNobody}). Pure.
 */
export const answersFileOf = (reach: OrganizationReach, organization: string | null): boolean =>
  !isHeldToOrganization(reach) ||
  organization === null ||
  (reach.kind === 'one' && reach.organizationId === organization)

/**
 * Whether a caller of this reach changes or removes a file of `organization`:
 * staff read every organisation's files, and change none of them. Pure.
 */
export const changesFileOf = (reach: OrganizationReach, organization: string | null): boolean =>
  organization === null || (reach.kind !== 'staff' && answersFileOf(reach, organization))
