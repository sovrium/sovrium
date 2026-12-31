/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema, fieldErrorSchema } from '../../error'
import {
  organizationMemberSchema,
  organizationMembersResponseSchema,
  staffOrganizationSchema,
} from '../organizations'

/**
 * One customer organisation as staff open it in the console, and the two acts
 * that end it. Staff only: anybody else, every API key and every connected
 * program get 404, as for an organisation that does not exist.
 *
 * - `GET /api/admin/organizations/{id}`: where it stands.
 * - `GET /api/admin/organizations/{id}/members?limit=&offset=`: its people, as
 *   they are listed to one of them, and what staff may do for each. No program
 *   reads it.
 * - `POST /api/admin/organizations/{id}/close` and `/erase`: its name typed
 *   again (`closeOrganizationRequestSchema`).
 */

/** The record describing the organisation, as the console links to it. */
const describingRecordSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table named by `auth.organizations.table`' }),
  id: Schema.String.annotate({ description: 'Id of the record' }),
  title: Schema.String.annotate({ description: 'What the record is called in its lists' }),
})

/** `GET /api/admin/organizations/{id}`. */
export const staffOrganizationResponseSchema = Schema.Struct({
  organization: Schema.Struct({
    ...staffOrganizationSchema.fields,
    record: Schema.NullOr(describingRecordSchema).annotate({
      description:
        'The record describing it; null when the app names no table, once it is gone, or when the reader may not read that table',
    }),
  }),
}).annotate({ identifier: 'StaffOrganizationDetail' })

/** One of its people, as staff read her. */
const staffOrganizationMemberSchema = Schema.Struct({
  ...organizationMemberSchema.fields,
  nameLabel: Schema.String.annotate({
    description: 'What to call her: her name, or her address when the account has none',
  }).check(Schema.isMinLength(1)),
  mayBecomeOwner: Schema.Boolean.annotate({
    description:
      'Whether staff are offered to make her its owner: true for each of its people while it is open and nobody owns it, false for everyone otherwise. The role is changed with `PATCH /api/organizations/{id}/members/{memberId}`',
  }),
}).annotate({ identifier: 'StaffOrganizationMember' })

/** `GET /api/admin/organizations/{id}/members?limit=&offset=`. */
export const staffOrganizationMembersResponseSchema = Schema.Struct({
  ...organizationMembersResponseSchema.fields,
  members: Schema.Array(staffOrganizationMemberSchema).annotate({
    description: 'One page of the people of the organisation, owners first, then by name',
  }),
}).annotate({ identifier: 'StaffOrganizationMembers' })

/** `POST /api/admin/organizations/{id}/erase`, once nothing of it is left to delete. */
export const eraseOrganizationResponseSchema = Schema.Struct({
  status: Schema.Literal('erased').annotate({
    description:
      'Nothing of it is left but the records a table must keep by law; erasing one already erased answers the same',
  }),
}).annotate({ identifier: 'EraseOrganizationResponse' })

/** Why an erasure did not finish. */
export const organizationErasureRefusalReasons = [
  'open',
  'linked',
  'store-out-of-reach',
  'files-left',
] as const

/**
 * The 409 of an erasure. One refused for the first three reasons deleted
 * nothing. `reason` is for a program; `message` is what the administrator reads,
 * in her language.
 */
export const organizationErasureRefusalResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: Schema.Literals(organizationErasureRefusalReasons).annotate({
    description:
      "'open': it must be closed first; 'linked': records of others are linked to its own by a link their table requires; 'store-out-of-reach': the settings in force do not reach a store its files are in; 'files-left': its records are gone, but the storage did not delete some files, or a server is still storing or replacing them; its name and its people stay until asking again finishes. `message` says it in the language of the reader, with the tables, the stores or the number of files",
  }),
}).annotate({ identifier: 'OrganizationErasureRefusal' })

/** The 403 of a closing or an erasing, where the app asks its administrators for a passkey. */
export const passkeyNeededResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: Schema.Literal('passkey-needed').annotate({
    description:
      'The act asks for the passkey again: the session was not opened with it in the last five minutes. Nothing ran',
  }),
}).annotate({ identifier: 'PasskeyNeeded' })

/** The 400 of an opening by staff for an address that has no account. */
export const organizationOwnerUnknownResponseSchema = Schema.Struct({
  ...errorResponseSchema.fields,
  reason: Schema.Literal('no-account').annotate({
    description: 'The address given for the owner has no account in the app. Nothing was opened',
  }),
  errors: Schema.Array(fieldErrorSchema).annotate({
    description:
      'The field of the request the refusal is about, `owner`, with the message, so a form shows it under that field',
  }),
}).annotate({ identifier: 'OrganizationOwnerUnknown' })

/**
 * `organizations` beside the records of a customer table, for whoever reads
 * those of every organisation: the name of each one the page of records names.
 *
 * The same reader keeps the list to one with `organization=<id>`; from anybody
 * else the parameter is ignored, like one the API does not know. In an exported
 * file the column `organization` holds the name instead of the id, and nothing
 * once it is erased.
 */
export const recordOrganizationNamesSchema = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.String)
).annotate({
  identifier: 'RecordOrganizationNames',
  description:
    'Display name of each organisation the records of this answer belong to, by its id; null once it is erased',
})
