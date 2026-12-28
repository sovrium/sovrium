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
 * `organization-settings`: rename the organisation its reader works in,
 * download everything it holds, and close it. For its owners: a member is
 * drawn nothing, so a page holding this alone is opened to
 * `organization:owner`.
 */
export const OrganizationSettingsTypeLiteral = Schema.Literal('organization-settings')

export const organizationSettingsFields = {
  ...coreFields,
  ...visibilityFields,
} as const
