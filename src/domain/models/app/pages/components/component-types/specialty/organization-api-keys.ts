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
 * `organization-api-keys`: the API keys that work in the organisation its reader
 * works in. An owner reads every one of them and revokes any; a member reads
 * and revokes her own. Each makes a key for this organisation only. Needs
 * `auth.apiKeys`.
 */
export const OrganizationApiKeysTypeLiteral = Schema.Literal('organization-api-keys')

export const organizationApiKeysFields = {
  ...coreFields,
  ...visibilityFields,
} as const
