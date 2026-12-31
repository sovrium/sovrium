/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The roles a person's access grants (`system.user_access`) give her, laid over
 * her session: a member holding `engineer` through a grant passes a page's
 * `access: [engineer]`. A page is judged on this session when it is visited, and
 * when one of its buttons is pressed.
 */

import type { SessionInfo } from './session-info'

/**
 * `session` with the grant roles `extras` beside its account role
 * (`effectiveRoles`), or itself when there are none. `role` keeps the account
 * role, for whatever reads that alone.
 */
export const withAccessRoles = (session: SessionInfo, extras: readonly string[]): SessionInfo =>
  extras.length === 0
    ? session
    : { ...session, effectiveRoles: [...new Set<string>([session.role, ...extras])] }
