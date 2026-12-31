/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { errorResponseSchema } from '../../error'
import {
  organizationApiKeysResponseSchema,
  organizationInvitationSchema,
  organizationInvitationsResponseSchema,
  organizationMembersResponseSchema,
  organizationResponseSchema,
  setActiveOrganizationRequestSchema,
} from '../organizations'

/**
 * What the four blocks of a customer organisation read and are answered,
 * beyond what its routes answer a program: a count beside a closed tab, a
 * person's name beside her address, the page to open after a choice, and a
 * word telling two refusals of one status apart. Each schema here is the
 * answer of a route `organizations.ts` lists, with the members the block needs.
 */

const count = (description: string) =>
  Schema.Int.annotate({ description }).check(Schema.isGreaterThanOrEqualTo(0))

const pagePath = (description: string) =>
  Schema.String.annotate({ description }).check(Schema.isStartingWith('/'))

// --- The switcher ------------------------------------------------------------

/** `POST /api/organizations/active`, sent from a page of the app. */
export const workInOrganizationRequestSchema = Schema.Struct({
  ...setActiveOrganizationRequestSchema.fields,
  page: optionalField(
    pagePath('Path of the page she is on, so that the answer says where she goes next')
  ),
}).annotate({ identifier: 'WorkInOrganizationRequest' })

/** Its answer: the organisation, and where she goes in it. */
export const workInOrganizationResponseSchema = Schema.Struct({
  ...organizationResponseSchema.fields,
  opens: optionalField(
    pagePath(
      'The page to open next: the one she was on when it names no record and is open to her in this organisation, else the one a sign-in lands on. Present when the request named its page'
    )
  ),
}).annotate({ identifier: 'WorkInOrganizationResponse' })

/**
 * Its 404: one answer for every organisation she may not work in, whatever the
 * reason, except the one that closed while she belonged to it.
 */
export const workInOrganizationRefusalResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: optionalField(
    Schema.Literal('closed').annotate({
      description:
        "'closed': she belonged to this organisation when it closed. Absent in every other case, one she was removed from, one erased and one that never existed alike",
    })
  ),
}).annotate({ identifier: 'WorkInOrganizationRefusal' })

// --- People ------------------------------------------------------------------

/** `GET /api/organizations/{id}/members?limit=&offset=`. */
export const organizationPeopleResponseSchema = Schema.Struct({
  ...organizationMembersResponseSchema.fields,
  waitingInvitations: optionalField(
    count('How many invitations nobody has answered yet. For an owner only; absent for a member')
  ),
}).annotate({ identifier: 'OrganizationPeople' })

/** `GET /api/organizations/{id}/invitations?limit=&offset=`, for an owner. */
export const waitingInvitationsResponseSchema = Schema.Struct({
  ...organizationInvitationsResponseSchema.fields,
  total: count('How many invitations nobody has answered yet, expired ones left out'),
}).annotate({ identifier: 'WaitingInvitations' })

/** The 201 of `POST /api/organizations/{id}/invitations`. */
export const sentInvitationResponseSchema = Schema.Struct({
  ...organizationInvitationSchema.fields,
  mailed: Schema.Boolean.annotate({
    description:
      'Whether its message left: the mail server took it. False when the app has no mail server, and when the server refused; the invitation waits all the same, and inviting the address again sends another',
  }),
}).annotate({ identifier: 'SentInvitation' })

// --- Refusals ----------------------------------------------------------------

/** What tells two refusals of one status apart, for the block that shows them. */
export const organizationRefusalReasons = [
  'already-member',
  'full',
  'address',
  'inviter',
  'last-owner',
  'domain',
] as const

/**
 * The 400, 409 or 429 of an act on the people of an organisation. The status
 * and the sentence are those of any other refusal; a 429 carries `Retry-After`.
 * A 400 for anything else, an address that is not whole included, has no word.
 */
export const organizationRefusalResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: Schema.Literals(organizationRefusalReasons).annotate({
    description:
      "400 'domain': the app accepts no address of this domain (`auth.allowedEmailDomains`). 409 'already-member': the address invited belongs already; 'full': the organisation has as many people as the operator allows; 'last-owner': it keeps at least one owner. 429 'address': this address was sent several invitations; 'inviter': this owner sent many",
  }),
}).annotate({ identifier: 'OrganizationRefusal' })

/** The 409 of an account that cannot be deleted, being the last owner somewhere. */
export const accountDeletionRefusalResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: Schema.Literal('last-owner').annotate({
    description: 'She is the last owner of organisations still open',
  }),
  organizations: Schema.Array(
    Schema.Struct({
      id: Schema.String.annotate({ description: 'Id of the organisation' }),
      name: Schema.String.annotate({ description: 'Its display name' }),
    })
  )
    .annotate({ description: 'Those she is the last owner of, by name' })
    .check(Schema.isMinLength(1)),
}).annotate({ identifier: 'AccountDeletionRefusal' })

// --- Keys --------------------------------------------------------------------

/** `GET /api/organizations/{id}/api-keys?holder=`. */
export const organizationApiKeysQuerySchema = Schema.Struct({
  holder: optionalField(
    Schema.Literal('me').annotate({
      description:
        "'me': only the caller's own keys, which a member may ask for. Left out, every key of its people, for an owner only",
    })
  ),
}).annotate({ identifier: 'OrganizationApiKeysQuery' })

const listedKey = organizationApiKeysResponseSchema.fields.apiKeys.value

/** Its answer: the keys, each with the name of the person holding it. */
export const organizationHeldApiKeysResponseSchema = Schema.Struct({
  apiKeys: Schema.Array(
    Schema.Struct({
      ...listedKey.fields,
      holderName: Schema.NullOr(Schema.String).annotate({
        description: 'Name on the account of the person the key acts as; null when it has none',
      }),
    })
  ).annotate({ description: 'The keys that work in the organisation, newest first' }),
}).annotate({ identifier: 'OrganizationHeldApiKeys' })
