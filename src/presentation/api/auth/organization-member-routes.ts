/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The people of a customer organisation over HTTP, in an app declaring
 * `auth.organizations`:
 *
 * - `GET /api/organizations/:id/members`: a page of them, for one of them; an
 *   owner also reads how many invitations wait.
 * - `PATCH /api/organizations/:id/members/:memberId`: change a role, as an
 *   owner or as staff.
 * - `DELETE /api/organizations/:id/members/:memberId`: remove one, as an owner.
 * - `POST /api/organizations/:id/leave`: leave it.
 *
 * Chained by `organization-routes.ts`, behind the same session middleware. A
 * visitor gets 401; whoever may not get the 404 of an organisation that does
 * not exist; 409 says the last owner cannot go (`reason: 'last-owner'`).
 */

import { Effect } from 'effect'
import {
  changeMemberRole,
  leaveOrganization,
  listOrganizationMembers,
  removeMember,
} from '@/application/use-cases/auth/organization-members'
import { organizationPeopleResponseSchema } from '@/domain/models/api/auth/organization-surfaces'
import {
  changeMemberRoleRequestSchema,
  organizationMemberSchema,
} from '@/domain/models/api/auth/organizations'
import { successResponseSchema } from '@/domain/models/api/common'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { decodeOrValidationResponse } from '@/presentation/api/runtime/effect-validator'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { requirePerson } from './organization-caller'
import { refuseOrganizationAct } from './organization-refusal'
import {
  DEFAULT_MEMBERS_PAGE,
  organizationMembersQuerySchema,
} from './organization-request-schemas'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

const organizationOf = (c: Context): string => c.req.param('id') ?? ''

/** `GET /api/organizations/:id/members`. */
const handleList = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const query = decodeOrValidationResponse(
    c,
    organizationMembersQuerySchema,
    c.req.query(),
    'query'
  )
  if (query instanceof Response) return query
  const { limit = DEFAULT_MEMBERS_PAGE, offset = 0 } = query
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        listOrganizationMembers(caller.session.userId, organizationOf(c), { limit, offset }),
        (people) =>
          people === undefined
            ? notFound(c)
            : shapedJson(c, people, organizationPeopleResponseSchema)
      )
    )
  )
}

/** `PATCH /api/organizations/:id/members/:memberId`. */
const handleChangeRole = async (c: Context, app: App): Promise<Response> => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const body = await validateRequest(c, changeMemberRoleRequestSchema)
  if (!body.success) return body.response
  const target = { organizationId: organizationOf(c), memberId: c.req.param('memberId') ?? '' }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(changeMemberRole(app, caller.session, target, body.data.role), (outcome) => {
        switch (outcome.kind) {
          case 'changed':
            return shapedJson(c, outcome.member, organizationMemberSchema)
          case 'absent':
            return notFound(c)
          case 'last-owner':
            return refuseOrganizationAct(c, outcome.kind)
        }
      })
    )
  )
}

/** The answer to a person going, whether she left or an owner removed her. */
const answerGone = (c: Context, outcome: 'removed' | 'absent' | 'last-owner'): Response => {
  switch (outcome) {
    case 'removed':
      return shapedJson(c, { success: true }, successResponseSchema)
    case 'absent':
      return notFound(c)
    case 'last-owner':
      return refuseOrganizationAct(c, outcome)
  }
}

/** `DELETE /api/organizations/:id/members/:memberId`. */
const handleRemove = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const target = { organizationId: organizationOf(c), memberId: c.req.param('memberId') ?? '' }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(removeMember(caller.session.userId, target), (outcome) => answerGone(c, outcome))
    )
  )
}

/** `POST /api/organizations/:id/leave`. */
const handleLeave = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(leaveOrganization(caller.session.userId, organizationOf(c)), (outcome) =>
        answerGone(c, outcome)
      )
    )
  )
}

/** Chain them. The caller has checked that the app serves organisations. */
export const chainOrganizationMemberRoutes = (honoApp: Hono, app: App): Hono =>
  honoApp
    .get('/api/organizations/:id/members', (c) => handleList(c))
    .patch('/api/organizations/:id/members/:memberId', (c) => handleChangeRole(c, app))
    .delete('/api/organizations/:id/members/:memberId', (c) => handleRemove(c))
    .post('/api/organizations/:id/leave', (c) => handleLeave(c))
