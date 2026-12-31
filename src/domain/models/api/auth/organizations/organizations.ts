/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { withDefault } from '../../schema-defaults'
import { sortKeysSchema } from '../../sort-keys'
import { apiKeyScopeAnswerSchema } from '../api-keys'

/**
 * Customer organisations, for an app declaring `auth.organizations`. Without
 * the block every route below answers 404.
 *
 * - `GET /api/organizations`: the caller's own, and whether she may open one.
 * - `POST /api/organizations`: open one; the caller becomes its owner.
 * - `PATCH /api/organizations/{id}`: rename it (owner).
 * - `POST /api/organizations/active`: choose the one she works in.
 * - `GET /api/organizations/{id}/members`: its people, a page at a time.
 * - `PATCH` and `DELETE /api/organizations/{id}/members/{memberId}`: change a
 *   role, remove a person (owner).
 * - `POST /api/organizations/{id}/leave`: leave it.
 * - `GET` and `POST /api/organizations/{id}/invitations`,
 *   `DELETE /api/organizations/{id}/invitations/{invitationId}` (owner).
 * - `POST /api/organizations/invitations/{invitationId}/accept`: join.
 * - `GET /api/organizations/{id}/api-keys`,
 *   `DELETE /api/organizations/{id}/api-keys/{keyId}`: the keys of its people
 *   that work in it (owner).
 * - `GET /api/organizations/{id}/export`: its records, files and history (owner).
 * - `POST /api/organizations/{id}/close`: close it (owner).
 * - `GET /api/admin/organizations`: every organisation, for staff.
 *
 * An organisation the caller does not belong to, and one that does not exist,
 * get the same 404; so does an act her role there does not allow. 409 is kept
 * for a conflict inside her own organisation.
 */

const text = (description: string) => Schema.String.annotate({ description })
const nonEmpty = (description: string) => text(description).check(Schema.isMinLength(1))
const count = (description: string) =>
  Schema.Int.annotate({ description }).check(Schema.isGreaterThanOrEqualTo(0))

/** The longest display name an organisation may carry. */
const MAX_NAME_LENGTH = 100

const nameSchema = nonEmpty('Display name of the organisation, at most 100 characters').check(
  Schema.isMaxLength(MAX_NAME_LENGTH)
)

/** The two roles inside an organisation, the higher first. */
export const organizationRoles = ['owner', 'member'] as const

export const organizationRoleSchema = Schema.Literals(organizationRoles).annotate({
  description:
    "The person's role inside this organisation: `owner` or `member`. It is no role of the app",
})

/** An organisation and the caller's own role in it. */
export const organizationMembershipSchema = Schema.Struct({
  id: nonEmpty('Id of the organisation'),
  name: text('Its display name'),
  role: organizationRoleSchema,
}).annotate({ identifier: 'OrganizationMembership' })

/** @public */
export type OrganizationMembership = Schema.Schema.Type<typeof organizationMembershipSchema>

/** `GET /api/organizations`. */
export const myOrganizationsResponseSchema = Schema.Struct({
  organizations: Schema.Array(organizationMembershipSchema).annotate({
    description: "The caller's open organisations, by name; empty when she belongs to none",
  }),
  active: Schema.NullOr(Schema.String).annotate({
    description: 'Id of the one she works in now; null when she belongs to none',
  }),
  canCreate: Schema.Boolean.annotate({
    description: 'Whether she may open one now, from `auth.organizations.creation`',
  }),
}).annotate({ identifier: 'MyOrganizations' })

/** `POST /api/organizations`. */
export const createOrganizationRequestSchema = Schema.Struct({
  name: nameSchema,
  record: optionalField(
    Schema.Record(Schema.String, Schema.Unknown).annotate({
      description:
        'Values of the record describing the organisation, by field name, judged by the permissions of `auth.organizations.table`. Refused with 400 when the app names no such table',
    })
  ),
  owner: optionalField(
    nonEmpty('For staff only: address of the account that becomes its owner, instead of the caller')
  ),
}).annotate({ identifier: 'CreateOrganizationRequest' })

/** `PATCH /api/organizations/{id}`. */
export const renameOrganizationRequestSchema = Schema.Struct({ name: nameSchema }).annotate({
  identifier: 'RenameOrganizationRequest',
})

/** The answer of a creation, a rename and a choice of organisation: the organisation, as `GET` lists it. */
export const organizationResponseSchema = Schema.Struct({
  organization: organizationMembershipSchema,
}).annotate({ identifier: 'OrganizationResponse' })

/** `POST /api/organizations/active`. */
export const setActiveOrganizationRequestSchema = Schema.Struct({
  organization: nonEmpty('Id of the organisation to work in, one the caller belongs to'),
}).annotate({ identifier: 'SetActiveOrganizationRequest' })

// --- Members -----------------------------------------------------------------

export const organizationMemberSchema = Schema.Struct({
  id: nonEmpty('Id of the membership, the target of a role change or a removal'),
  userId: nonEmpty('Id of the account'),
  name: Schema.NullOr(Schema.String).annotate({ description: 'Name on the account' }),
  email: text('Address of the account'),
  role: organizationRoleSchema,
  joinedAt: looseIsoDateTime({ description: 'When the person joined' }),
}).annotate({ identifier: 'OrganizationMember' })

/** `GET /api/organizations/{id}/members?limit=&offset=`. */
export const organizationMembersResponseSchema = Schema.Struct({
  members: Schema.Array(organizationMemberSchema).annotate({
    description: 'One page of the people of the organisation, owners first, then by name',
  }),
  total: count('How many people the organisation has'),
}).annotate({ identifier: 'OrganizationMembers' })

/** `PATCH /api/organizations/{id}/members/{memberId}`. */
export const changeMemberRoleRequestSchema = Schema.Struct({
  role: organizationRoleSchema,
}).annotate({ identifier: 'ChangeMemberRoleRequest' })

// --- Invitations -------------------------------------------------------------

/** `POST /api/organizations/{id}/invitations`. */
export const inviteMemberRequestSchema = Schema.Struct({
  email: nonEmpty('Address the invitation is sent to; only its account may accept it'),
  role: organizationRoleSchema,
}).annotate({ identifier: 'InviteMemberRequest' })

export const organizationInvitationSchema = Schema.Struct({
  id: nonEmpty('Id of the invitation'),
  email: text('Address it was sent to'),
  role: organizationRoleSchema,
  expiresAt: looseIsoDateTime({ description: 'When it stops working' }),
}).annotate({ identifier: 'OrganizationInvitation' })

/** `GET /api/organizations/{id}/invitations`: those still waiting for an answer. */
export const organizationInvitationsResponseSchema = Schema.Struct({
  invitations: Schema.Array(organizationInvitationSchema).annotate({
    description:
      'The invitations nobody has accepted yet, the next to run out first; expired ones are left out',
  }),
}).annotate({ identifier: 'OrganizationInvitations' })

/** The longest value an acceptance may carry, a password included. */
const MAX_ACCEPTANCE_FIELD = 1024

const acceptanceField = (description: string) =>
  optionalField(text(description).check(Schema.isMaxLength(MAX_ACCEPTANCE_FIELD)))

/**
 * `POST /api/organizations/invitations/{invitationId}/accept`, all of it
 * optional: somebody signed in with the address invited sends nothing.
 *
 * @public
 */
export const acceptOrganizationInvitationRequestSchema = Schema.Struct({
  token: acceptanceField(
    'What the link of the message carries, sent by the page it opens. A visitor without it answers 401'
  ),
  password: acceptanceField(
    'For an address with no account: the password chosen, held to the rules of the app'
  ),
  name: acceptanceField(
    'For an address with no account: the name on it. Left out, the part of the address before the @'
  ),
}).annotate({ identifier: 'AcceptOrganizationInvitationRequest' })

// --- Keys --------------------------------------------------------------------

/** `GET /api/organizations/{id}/api-keys`: never a key, nor its hash. */
export const organizationApiKeysResponseSchema = Schema.Struct({
  apiKeys: Schema.Array(
    Schema.Struct({
      id: nonEmpty('Id of the key, the target of a revocation'),
      name: Schema.NullOr(Schema.String).annotate({ description: 'Name the key was given' }),
      holder: text('Address of the person the key acts as'),
      scope: apiKeyScopeAnswerSchema,
      createdAt: looseIsoDateTime({ description: 'When the key was made' }),
      lastUsedAt: Schema.NullOr(
        looseIsoDateTime({ description: 'When the key was last presented' })
      ).annotate({ description: 'When the key was last presented; null if never' }),
    })
  ).annotate({ description: 'The keys of its people that work in it, newest first' }),
}).annotate({ identifier: 'OrganizationApiKeys' })

// --- Closure -----------------------------------------------------------------

/** `POST /api/organizations/{id}/close`. */
export const closeOrganizationRequestSchema = Schema.Struct({
  name: nonEmpty('The display name of the organisation, typed again to confirm'),
}).annotate({ identifier: 'CloseOrganizationRequest' })

export const closeOrganizationResponseSchema = Schema.Struct({
  closedAt: looseIsoDateTime({
    description: 'When access ended; closing one already closed keeps its first date',
  }),
}).annotate({ identifier: 'CloseOrganizationResponse' })

// --- Staff -------------------------------------------------------------------

/** Where an organisation stands. */
export const organizationStatuses = ['open', 'closed', 'erased'] as const

export const staffOrganizationSchema = Schema.Struct({
  id: nonEmpty('Id of the organisation'),
  name: Schema.NullOr(Schema.String).annotate({
    description: 'Its display name; null once it is erased',
  }),
  nameLabel: nonEmpty(
    "What a list calls it, in the language of the reader: its display name, or the words for an erased one, such as 'Name erased'"
  ),
  status: Schema.Literals(organizationStatuses).annotate({
    description:
      "'open'; 'closed': nobody of it has access and its records are kept; 'erased': only the records a table must keep by law remain",
  }),
  statusLabel: nonEmpty("`status` in the language of the reader, such as 'Open'"),
  memberCount: count('How many people belong to it'),
  memberCountLabel: nonEmpty(
    "`memberCount` in words, in the language of the reader: '1 person', '2 people'"
  ),
  owners: Schema.Array(Schema.String).annotate({ description: 'Addresses of its owners' }),
  ownerCount: count('How many of its people own it'),
  ownersLabel: text(
    "Its owners in a few words, in the language of the reader: the first address, then how many more ('nora@brindle.example, 1 more'), or how many own it when none has an address, or 'No owner'; empty once it is erased"
  ),
  createdAt: looseIsoDateTime({ description: 'When it was opened' }),
  closedAt: Schema.NullOr(looseIsoDateTime({ description: 'When it was closed' })).annotate({
    description: 'When it was closed; null while it is open',
  }),
  recordId: Schema.NullOr(Schema.String).annotate({
    description:
      'Id of the record describing it in `auth.organizations.table`; null when the app names no table, when the record is missing, or when the reader may not read that table',
  }),
}).annotate({ identifier: 'StaffOrganization' })

/**
 * What staff may order the list by, and so its `sortKeys`. Its owners, the
 * number of its people and where it stands are drawn, not ordered by.
 */
export const staffOrganizationsSortFields = ['nameLabel', 'createdAt', 'closedAt'] as const

export const staffOrganizationsSortSchema = optionalField(
  Schema.Literals(staffOrganizationsSortFields).annotate({
    description:
      'What to order by; left out, by name. Accepts the combined `field:direction` spelling a column header emits. In either direction an erased organisation comes last by `nameLabel`, and one still open comes last by `closedAt`.',
  })
)

export const staffOrganizationsOrderSchema = Schema.Literals(['asc', 'desc'])
  .annotate({ description: 'Sort direction, applied to `sort`. Default `asc`.' })
  .pipe(withDefault('asc'))

/** `GET /api/admin/organizations?status=&search=&sort=&order=&limit=&offset=`. */
export const staffOrganizationsResponseSchema = Schema.Struct({
  organizations: Schema.Array(staffOrganizationSchema).annotate({
    description: 'One page of the organisations of the app, by name unless `sort` says otherwise',
  }),
  total: count('How many organisations match'),
  sortKeys: optionalField(sortKeysSchema),
}).annotate({ identifier: 'StaffOrganizations' })
