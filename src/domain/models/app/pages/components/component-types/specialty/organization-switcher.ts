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
 * `organization-switcher`: the customer organisation its reader works in, by
 * name and role, and a menu to work in another of hers or open one more. With
 * one organisation and no right to open another it is a name and nothing to
 * press. Drawn for nobody who belongs to none.
 *
 * Its own type because no action changes the organisation a person works in,
 * and no option because what it lists and offers is decided by who she is.
 */
export const OrganizationSwitcherTypeLiteral = Schema.Literal('organization-switcher')

export const organizationSwitcherFields = {
  ...coreFields,
  ...visibilityFields,
} as const
