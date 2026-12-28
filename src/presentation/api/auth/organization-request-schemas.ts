/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { MAX_PAGE_SIZE } from '@/domain/models/api/common'

/**
 * The request shapes of the organisation routes that the wire contracts
 * (`domain/models/api/auth/organizations`) do not write out: the page of a list
 * of people, and of a list of invitations.
 */

/** How many people a page holds when the request names no `limit`. */
export const DEFAULT_MEMBERS_PAGE = 50

/** `GET /api/organizations/{id}/members?limit=&offset=`. */
export const organizationMembersQuerySchema = Schema.Struct({
  limit: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: `How many people a page holds, 1 to ${MAX_PAGE_SIZE}. Default: ${DEFAULT_MEMBERS_PAGE}`,
    }).check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_PAGE_SIZE }))
  ),
  offset: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: 'How many people to skip. Default: 0',
    }).check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))
  ),
})

/** `GET /api/organizations/{id}/invitations?limit=&offset=`. */
export const organizationInvitationsQuerySchema = Schema.Struct({
  limit: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: `How many invitations a page holds, 1 to ${MAX_PAGE_SIZE}. Left out, every one`,
    }).check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_PAGE_SIZE }))
  ),
  offset: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: 'How many invitations to skip. Default: 0',
    }).check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))
  ),
})
