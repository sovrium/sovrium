/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ORGANIZATION_CREATION_MODES } from './organizations'

/**
 * Who may open a customer organisation (`auth.organizations.creation`), and
 * how many one person may belong to. Pure: the callers read the facts, this
 * decides, so the list that says "you may open one" and the route that opens
 * it never disagree.
 */

/** @public */
export type OrganizationCreationMode = (typeof ORGANIZATION_CREATION_MODES)[number]

/** What the decision needs to know about the person asking. */
export interface OrganizationOpener {
  /** She administers the app. */
  readonly staff: boolean
  /** Her address is verified. */
  readonly verified: boolean
  /** How many organisations she belongs to. */
  readonly belongsTo: number
}

/** `allowed`; `refused`: the app does not let her; `at-limit`: the operator's number is reached. */
export type OpeningStanding = 'allowed' | 'refused' | 'at-limit'

/** The app's choice of who may open one, `staff` when it says nothing. */
export const organizationCreationMode = (app: {
  readonly auth?: {
    readonly organizations?: { readonly creation?: OrganizationCreationMode | undefined }
  }
}): OrganizationCreationMode => app.auth?.organizations?.creation ?? 'staff'

/**
 * Whether someone already in `belongsTo` organisations may join one more.
 * Without a limit she always may.
 */
export const hasRoomForOneMore = (belongsTo: number, limit: number | undefined): boolean =>
  limit === undefined || belongsTo < limit

/** The most organisations somebody may belong to once hers is open, and what past it is. */
export interface OpeningBound {
  readonly limit: number
  readonly past: Exclude<OpeningStanding, 'allowed'>
}

/**
 * What holds once the organisation is open, for the check made again on what
 * was written: `undefined` when nothing does. A person opening her own at
 * sign-up has that one; everybody else has the operator's number, if any.
 */
export const openingBound = (
  mode: OrganizationCreationMode,
  staff: boolean,
  limit: number | undefined
): OpeningBound | undefined => {
  if (mode === 'sign-up' && !staff) return { limit: 1, past: 'refused' }
  return limit === undefined ? undefined : { limit, past: 'at-limit' }
}

/** Whether the mode admits her, whatever number she belongs to. */
const admits = (mode: OrganizationCreationMode, opener: OrganizationOpener): boolean => {
  if (opener.staff) return true
  if (mode === 'members') return true
  return mode === 'sign-up' && opener.verified && opener.belongsTo === 0
}

/**
 * Where a person stands on opening an organisation for herself.
 *
 * - staff may in every mode;
 * - `sign-up`: a person of no organisation whose address is verified; a further
 *   one goes through staff;
 * - `members`: any signed-in person.
 *
 * The operator's number per person holds for all of them, staff included. Who
 * may not open one is told so before the number is looked at.
 */
export const openingStanding = (
  mode: OrganizationCreationMode,
  opener: OrganizationOpener,
  limit: number | undefined
): OpeningStanding => {
  if (!admits(mode, opener)) return 'refused'
  return hasRoomForOneMore(opener.belongsTo, limit) ? 'allowed' : 'at-limit'
}
