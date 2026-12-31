/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusals a page tells apart by one word (`reason`), beside the sentence
 * and the status any other refusal carries.
 */

import {
  accountDeletionRefusalResponseSchema,
  organizationRefusalResponseSchema,
  workInOrganizationRefusalResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import { ApiErrorCode } from '@/domain/models/api/error'
import { conflict, notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import { RATE_LIMITED_MESSAGE } from '@/presentation/api/runtime/rate-limit-response'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { MailingWait } from '@/application/use-cases/auth/organization-invitations'
import type { Context } from 'hono'

/** The sentence of each act refused with `409`. */
const CONFLICTS = {
  'already-member': 'This person already belongs to the organisation',
  full: 'The organisation has as many people as it may',
  'last-owner':
    'An organisation keeps at least one owner: name another owner first, or close the organisation',
} as const

/** The `404` of choosing an organisation that closed while she belonged to it. */
export const refuseClosedOrganization = (c: Context, message?: string): Response =>
  shapedJson(
    c,
    { ...notFoundBody(message), reason: 'closed' },
    workInOrganizationRefusalResponseSchema,
    404
  )

/** The `400` of an address whose domain the app does not accept. */
export const refuseInvitedDomain = (c: Context): Response =>
  shapedJson(
    c,
    {
      success: false,
      message: 'This app takes no account at this address',
      code: ApiErrorCode.BAD_REQUEST,
      reason: 'domain',
    },
    organizationRefusalResponseSchema,
    400
  )

/** The `409` of an act on the people of an organisation. */
export const refuseOrganizationAct = (c: Context, reason: keyof typeof CONFLICTS): Response =>
  shapedJson(
    c,
    { success: false, message: CONFLICTS[reason], code: ApiErrorCode.CONFLICT, reason },
    organizationRefusalResponseSchema,
    409
  )

/** The `429` of an invitation not mailed: whose number is spent, and the seconds to wait. */
export const refuseMailing = (c: Context, { reason, retryAfter }: MailingWait): Response => {
  c.header('Retry-After', String(retryAfter))
  return shapedJson(
    c,
    { success: false, message: RATE_LIMITED_MESSAGE, code: ApiErrorCode.RATE_LIMITED, reason },
    organizationRefusalResponseSchema,
    429
  )
}

/** The `409` of an account that cannot go: its last organisations named, when they are why. */
export const refuseAccountRemoval = (c: Context, refusal: AccountRemovalRefusal): Response =>
  refusal.reason === 'last-admin'
    ? conflict(c, refusal.message)
    : shapedJson(
        c,
        { success: false, code: ApiErrorCode.CONFLICT, ...refusal },
        accountDeletionRefusalResponseSchema,
        409
      )
