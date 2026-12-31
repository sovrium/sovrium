/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { visibilityFields } from '../modules/visibility'

/**
 * `organization-people`: who belongs to the organisation its reader works in.
 * An owner invites, changes a role, removes a person and follows the
 * invitations waiting; a member reads the list and may leave.
 *
 * Its own type because `dataSource: { auth: members }` reads the accounts of
 * the whole app, for its administrators only.
 */
export const OrganizationPeopleTypeLiteral = Schema.Literal('organization-people')

export const organizationPeopleFields = {
  ...coreFields,
  ...visibilityFields,
} as const
