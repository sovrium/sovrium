/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type {
  OwnOrganization,
  OwnOrganizations,
} from '@/domain/models/app/auth/organizations-service'

/** The words of the switcher, in the page language, the author's own first. */
export interface OrganizationSwitcherWords {
  readonly menu: string
  readonly open: string
  readonly choose: string
  readonly gone: string
  readonly goneChoose: string
  readonly removed: string
  readonly removedChoose: string
  readonly failed: string
  readonly owner: string
  readonly member: string
}

/**
 * What the switcher shows before it is pressed: the organisation its reader
 * works in (`undefined` when she works in none), the two lines beside its tile,
 * and whether there is anything to press.
 */
export interface OrganizationSwitcherFace {
  readonly organization: OwnOrganization | undefined
  readonly title: string
  readonly detail: string
  /** A menu opens from it; else it is a name and nothing to press. */
  readonly opens: boolean
}

/**
 * The face of the switcher, decided once for the server's draw and the
 * browser's so that nothing changes when the script arrives. `undefined` for
 * somebody who belongs to no organisation: nothing is drawn.
 */
export const organizationSwitcherFace = (
  { organizations, active, canCreate }: OwnOrganizations,
  words: OrganizationSwitcherWords,
  appName: string
): OrganizationSwitcherFace | undefined => {
  if (organizations.length === 0) return undefined
  const organization = organizations.find(({ id }) => id === active)
  if (organization === undefined) {
    return { organization, title: words.choose, detail: appName, opens: true }
  }
  const opens = organizations.length > 1 || canCreate
  return {
    organization,
    title: organization.name,
    detail: opens ? words[organization.role] : appName,
    opens,
  }
}
