/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OrganizationReach } from './organization-reach-service'

/**
 * Whether work that belongs to no organisation began as the operator's own: a
 * schedule, a call proving the secret of its webhook, or staff. It reaches no
 * more records for it. What it opens under a name the operator's other work
 * uses too (a browser session) is the operator's, and nobody else's. Pure.
 */

/** How the work that has a reach naming no organisation began. */
export interface ReachStart {
  /**
   * Whether the operator's own start began it. Unsaid, it is so for staff, and
   * for nobody else.
   */
  readonly byOperator?: boolean
}

/** Whether what has this reach began with a start of the operator's own. */
export const beganByOperator = (reach: OrganizationReach): boolean => {
  if (reach.kind === 'neutral' || reach.kind === 'one') return false
  return reach.byOperator ?? reach.kind === 'staff'
}

/** `reach`, its work begun by the operator or not; unchanged inside one organisation, and in an app declaring none. */
export const begunByOperator = (
  reach: OrganizationReach,
  byOperator: boolean
): OrganizationReach =>
  reach.kind === 'neutral' || reach.kind === 'one' || beganByOperator(reach) === byOperator
    ? reach
    : { ...reach, byOperator }

/**
 * Whether work of this reach has a browser session under a name: an
 * organisation its own; the operator's work one more, whatever began an
 * automation serving every organisation; any other work of no organisation
 * none. Always so in an app declaring no organisation.
 */
export const hasBrowserSessions = (reach: OrganizationReach): boolean =>
  reach.kind === 'none' || reach.kind === 'staff' ? beganByOperator(reach) : true
