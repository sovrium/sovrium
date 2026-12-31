/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  organizationApiKeysQuerySchema,
  organizationHeldApiKeysResponseSchema,
  organizationOwnerUnknownResponseSchema,
  organizationPeopleResponseSchema,
  organizationRefusalResponseSchema,
  sentInvitationResponseSchema,
  waitingInvitationsResponseSchema,
  workInOrganizationRefusalResponseSchema,
  workInOrganizationRequestSchema,
  workInOrganizationResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import {
  acceptOrganizationInvitationRequestSchema,
  changeMemberRoleRequestSchema,
  closeOrganizationRequestSchema,
  closeOrganizationResponseSchema,
  createOrganizationRequestSchema,
  inviteMemberRequestSchema,
  myOrganizationsResponseSchema,
  organizationMemberSchema,
  organizationResponseSchema,
  renameOrganizationRequestSchema,
} from '@/domain/models/api/auth/organizations'
import { successResponseSchema } from '@/domain/models/api/common'
import { errorResponseSchema, validationErrorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import { type StaticGroupSpec } from '../openapi/route-spec'
import {
  organizationInvitationsQuerySchema,
  organizationMembersQuerySchema,
} from './organization-request-schemas'

const error = (description: string) => effectJsonResponse(errorResponseSchema, description)
const refusal = (description: string) =>
  effectJsonResponse(organizationRefusalResponseSchema, description)
const visitor = error('Not authenticated')
const absent = error(
  'No such organisation, not one of the caller’s, or an act her role there does not allow; also every request to an app serving no organisations'
)

const idParam = effectParameters(
  Schema.Struct({ id: Schema.String.annotate({ description: 'Id of the organisation' }) }),
  'path'
)

const organizationId = Schema.String.annotate({ description: 'Id of the organisation' })

const memberParams = effectParameters(
  Schema.Struct({
    id: organizationId,
    memberId: Schema.String.annotate({ description: 'Id of the membership, from the list' }),
  }),
  'path'
)

const invitationId = Schema.String.annotate({ description: 'Id of the invitation' })
const lastOwner = refusal(
  'She is its last owner, and an organisation keeps at least one: `reason` is `last-owner`'
)
const done = effectJsonResponse(successResponseSchema, 'Done')

/** The people of an organisation, and leaving it. */
const memberRoutes: StaticGroupSpec['routes'] = [
  {
    method: 'get',
    pathTemplate: '/api/organizations/{id}/members',
    summary: 'List the people of an organisation',
    description:
      'One page of its people, owners first, then by name. For its own people only. An owner also reads how many invitations wait for an answer.',
    operationIdBase: 'listOrganizationMembers',
    parameters: [...idParam, ...effectParameters(organizationMembersQuerySchema, 'query')],
    responses: {
      200: effectJsonResponse(organizationPeopleResponseSchema, 'A page of its people'),
      400: error('Not a page'),
      401: visitor,
      404: absent,
    },
  },
  {
    method: 'patch',
    pathTemplate: '/api/organizations/{id}/members/{memberId}',
    summary: 'Change the role of a person',
    description:
      'Makes a person an owner or a member. For its owners, and for an administrator of the app when its owner is gone.',
    operationIdBase: 'changeOrganizationMemberRole',
    parameters: memberParams,
    request: { body: effectJsonBody(changeMemberRoleRequestSchema) },
    responses: {
      200: effectJsonResponse(organizationMemberSchema, 'The person, with her new role'),
      400: error('Not one of the two roles'),
      401: visitor,
      404: absent,
      409: lastOwner,
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/organizations/{id}/members/{memberId}',
    summary: 'Remove a person',
    description: 'Ends her access from her next request, on every device. Its owners only.',
    operationIdBase: 'removeOrganizationMember',
    parameters: memberParams,
    responses: { 200: done, 401: visitor, 404: absent, 409: lastOwner },
  },
  {
    method: 'post',
    pathTemplate: '/api/organizations/{id}/leave',
    summary: 'Leave an organisation',
    description: 'Ends the caller’s own membership. What she filed there stays.',
    operationIdBase: 'leaveOrganization',
    parameters: idParam,
    responses: { 200: done, 401: visitor, 404: absent, 409: lastOwner },
  },
]

/** The API keys working in an organisation. */
const apiKeyRoutes: StaticGroupSpec['routes'] = [
  {
    method: 'get',
    pathTemplate: '/api/organizations/{id}/api-keys',
    summary: 'List the API keys working in an organisation',
    description:
      'Every key of its people that works in it, with its holder and limits, newest first, and never its text. Its owners only; with holder=me, the caller’s own keys, for any of its people.',
    operationIdBase: 'listOrganizationApiKeys',
    parameters: [...idParam, ...effectParameters(organizationApiKeysQuerySchema, 'query')],
    responses: {
      200: effectJsonResponse(organizationHeldApiKeysResponseSchema, 'The keys'),
      400: error('A holder other than me'),
      401: visitor,
      404: absent,
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/organizations/{id}/api-keys/{keyId}',
    summary: 'Revoke an API key working in an organisation',
    description:
      'Ends a key of one of its people, which answers 401 from its next request. Its owners only.',
    operationIdBase: 'revokeOrganizationApiKey',
    parameters: effectParameters(
      Schema.Struct({
        id: organizationId,
        keyId: Schema.String.annotate({ description: 'Id of the key, from the list' }),
      }),
      'path'
    ),
    responses: { 200: done, 401: visitor, 404: absent },
  },
]

/** The invitations to an organisation. */
const invitationRoutes: StaticGroupSpec['routes'] = [
  {
    method: 'get',
    pathTemplate: '/api/organizations/{id}/invitations',
    summary: 'List the invitations still waiting',
    description:
      'Those nobody accepted yet, the first to run out first, and how many there are. A page of them when a limit is given, else every one. Its owners only.',
    operationIdBase: 'listOrganizationInvitations',
    parameters: [...idParam, ...effectParameters(organizationInvitationsQuerySchema, 'query')],
    responses: {
      200: effectJsonResponse(waitingInvitationsResponseSchema, 'The invitations waiting'),
      400: error('Not a page'),
      401: visitor,
      404: absent,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/organizations/{id}/invitations',
    summary: 'Invite a person',
    description:
      'Sends an invitation to an address, which replaces the one it had. The answer never says whether the address has an account, nor carries the link the message holds. Its owners only.',
    operationIdBase: 'inviteOrganizationMember',
    parameters: idParam,
    request: { body: effectJsonBody(inviteMemberRequestSchema) },
    responses: {
      201: effectJsonResponse(
        sentInvitationResponseSchema,
        'The invitation, and whether its message left'
      ),
      400: effectJsonResponse(
        Schema.Union([organizationRefusalResponseSchema, errorResponseSchema]),
        'An address of a domain the app does not accept (`reason` is `domain`), or, without a `reason`, not an address or not one of the two roles'
      ),
      401: visitor,
      404: absent,
      409: refusal(
        'She already belongs to it (`already-member`), or it has as many people as the operator allows (`full`)'
      ),
      429: refusal(
        'Too many invitations in a short time, to this address (`address`) or from this owner (`inviter`); `Retry-After` holds the seconds to wait'
      ),
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/organizations/{id}/invitations/{invitationId}',
    summary: 'Cancel an invitation',
    description: 'Its link stops working. Its owners only.',
    operationIdBase: 'cancelOrganizationInvitation',
    parameters: effectParameters(Schema.Struct({ id: organizationId, invitationId }), 'path'),
    responses: { 200: done, 401: visitor, 404: absent },
  },
  {
    method: 'post',
    pathTemplate: '/api/organizations/invitations/{invitationId}/accept',
    summary: 'Accept an invitation',
    description:
      'Joins the organisation and works in it. Somebody signed in with the address invited sends no body. An address with no account opens one with the token of its message and a password, and is signed in.',
    operationIdBase: 'acceptOrganizationInvitation',
    parameters: effectParameters(Schema.Struct({ invitationId }), 'path'),
    request: { body: effectJsonBody(acceptOrganizationInvitationRequestSchema) },
    responses: {
      200: effectJsonResponse(organizationResponseSchema, 'The organisation joined'),
      400: error('The password is refused'),
      401: visitor,
      404: error(
        'No such invitation, or one accepted, cancelled, past its date or sent to somebody else'
      ),
      409: error('She already belongs to it, or the address has an account to sign in to'),
    },
  },
]

/** Taking an organisation's data away, and its end. */
const lifecycleRoutes: StaticGroupSpec['routes'] = [
  {
    method: 'get',
    pathTemplate: '/api/organizations/{id}/export',
    summary: 'Export an organisation',
    description:
      'One ZIP of what its owner may read and export: its people, its records with their comments and history, and its files. Written as it is read. Its owners only; an API key cannot export one.',
    operationIdBase: 'exportOrganization',
    parameters: idParam,
    responses: {
      200: {
        description: 'The organisation as one ZIP',
        content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } },
      },
      401: visitor,
      404: absent,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/organizations/{id}/close',
    summary: 'Close an organisation',
    description:
      'Ends every access to it at once: its people, its API keys and its connected clients. Its records are kept. Its owners only, by typing its name; an API key cannot close one.',
    operationIdBase: 'closeOrganization',
    parameters: idParam,
    request: { body: effectJsonBody(closeOrganizationRequestSchema) },
    responses: {
      200: effectJsonResponse(closeOrganizationResponseSchema, 'When access ended'),
      400: error('Not its name'),
      401: visitor,
      404: absent,
    },
  },
]

/** Customer organisations, served only when `auth.organizations` is declared. */
export const organizationsGroup: StaticGroupSpec = {
  tag: 'Organizations',
  tagDescription:
    'The customer organisations of an app declaring auth.organizations; every route answers 404 in any other app. In such an app, any write sent from a page drawn in another organisation than the one the caller works in is answered 409 with `error` organization_changed, naming that one (`organization`) and the one the page was drawn in (`drawnIn`, null when she no longer belongs to it)',
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/organizations',
      summary: 'List my organisations',
      description:
        'The organisations the caller belongs to with her role in each, the one she works in, and whether she may open one.',
      operationIdBase: 'listMyOrganizations',
      responses: {
        200: effectJsonResponse(myOrganizationsResponseSchema, 'The caller’s organisations'),
        401: visitor,
        404: absent,
      },
    },
    {
      method: 'post',
      pathTemplate: '/api/organizations',
      summary: 'Open an organisation',
      description:
        'Opens an organisation with the record describing it. The caller becomes its owner and works in it, unless staff name the account that owns it.',
      operationIdBase: 'createOrganization',
      request: { body: effectJsonBody(createOrganizationRequestSchema) },
      responses: {
        201: effectJsonResponse(organizationResponseSchema, 'The organisation, open'),
        400: effectJsonResponse(
          Schema.Union([
            organizationOwnerUnknownResponseSchema,
            validationErrorResponseSchema,
            errorResponseSchema,
          ]),
          'Not an organisation, a value of its record that its table refuses, or an owner staff name who has no account'
        ),
        401: visitor,
        404: absent,
        409: error('A value already taken, or one organisation more than the operator allows'),
        422: error('A value of its record that is not one its field takes'),
        503: error('A file of its record that could not be read or stored'),
      },
    },
    {
      method: 'patch',
      pathTemplate: '/api/organizations/{id}',
      summary: 'Rename an organisation',
      description: 'Changes the display name. Its owners only.',
      operationIdBase: 'renameOrganization',
      parameters: idParam,
      request: { body: effectJsonBody(renameOrganizationRequestSchema) },
      responses: {
        200: effectJsonResponse(organizationResponseSchema, 'The organisation, renamed'),
        400: error('Not a display name'),
        401: visitor,
        404: absent,
      },
    },
    {
      method: 'post',
      pathTemplate: '/api/organizations/active',
      summary: 'Choose the organisation to work in',
      description:
        'Changes the organisation the caller’s session works in. The choice grants nothing: her membership is read on every request. A page that sends its own path is answered the page to open next.',
      operationIdBase: 'setActiveOrganization',
      request: { body: effectJsonBody(workInOrganizationRequestSchema) },
      responses: {
        200: effectJsonResponse(workInOrganizationResponseSchema, 'The organisation now worked in'),
        400: error('No organisation named, or a page that is not a path of the app'),
        401: visitor,
        404: effectJsonResponse(
          workInOrganizationRefusalResponseSchema,
          'No such organisation, or not one the caller may work in; `reason` is `closed` when it closed while she belonged to it. Also every request to an app serving no organisations'
        ),
      },
    },
    ...memberRoutes,
    ...invitationRoutes,
    ...apiKeyRoutes,
    ...lifecycleRoutes,
  ],
}
