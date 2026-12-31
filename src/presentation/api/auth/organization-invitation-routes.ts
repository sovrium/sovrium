/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The invitations to a customer organisation over HTTP, in an app declaring
 * `auth.organizations`:
 *
 * - `GET /api/organizations/:id/invitations`: those nobody answered, a page of
 *   them when asked (owner).
 * - `POST /api/organizations/:id/invitations`: invite an address (owner).
 * - `DELETE /api/organizations/:id/invitations/:invitationId`: cancel (owner).
 * - `POST /api/organizations/invitations/:invitationId/accept`: join.
 * - `GET /join-organization`: the page the message links to, unless the app
 *   draws its own there.
 *
 * Chained with the other auth routes, which hold the mailer and the account
 * store; the session middleware of every address under `/api/organizations` is
 * registered by `organization-routes.ts`. Whoever may not gets the 404 of an
 * organisation that does not exist. No answer carries the token of a message.
 */

import { Effect } from 'effect'
import { Invitations } from '@/application/ports/services/invitations'
import {
  acceptOrganizationInvitation,
  openOrganizationInvitation,
} from '@/application/use-cases/auth/accept-organization-invitation'
import {
  cancelOrganizationInvitation,
  inviteMember,
  listOrganizationInvitations,
} from '@/application/use-cases/auth/organization-invitations'
import {
  organizationRefusalResponseSchema,
  sentInvitationResponseSchema,
  waitingInvitationsResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import {
  acceptOrganizationInvitationRequestSchema,
  inviteMemberRequestSchema,
  organizationResponseSchema,
} from '@/domain/models/api/auth/organizations'
import { successResponseSchema } from '@/domain/models/api/common'
import { ApiErrorCode } from '@/domain/models/api/error'
import { ORGANIZATION_INVITATION_PAGE } from '@/domain/models/app/auth/organization-invitation-link-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { authMiddleware } from '@/presentation/api/middleware/auth'
import {
  badRequest,
  conflict,
  notFound,
  unauthorized,
} from '@/presentation/api/runtime/auth-helpers'
import { decodeOrValidationResponse } from '@/presentation/api/runtime/effect-validator'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { endCarriedGuestSession } from './admin-invitation-accept-response'
import { invitationSendWait } from './auth-address-budgets'
import { accountAtPage, heldByKey, requirePerson } from './organization-caller'
import { answerInvitationPage } from './organization-invitation-page'
import { refuseInvitedDomain, refuseMailing, refuseOrganizationAct } from './organization-refusal'
import { organizationInvitationsQuerySchema } from './organization-request-schemas'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type {
  OrganizationInvitationEngine,
  OrganizationInvitationMailer,
} from '@/application/ports/contracts/organization-invitation-engine'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Context, Hono } from 'hono'

/** What the routes are built with. */
export interface OrganizationInvitationRouteDeps {
  readonly authInstance: Readonly<ReturnType<typeof createAuthInstance>>
  readonly app: App
  readonly send: OrganizationInvitationMailer
  readonly invitations: InvitationServices
  /** Builds the calls over the instance; not called for an app serving no organisations. */
  readonly engineOver: (
    auth: Readonly<ReturnType<typeof createAuthInstance>>
  ) => OrganizationInvitationEngine
}

/** The same, with the calls built. */
interface Built extends OrganizationInvitationRouteDeps {
  readonly engine: OrganizationInvitationEngine
}

/** Her change to the organisation the address names. */
const changeOf = (c: Context, userId: string) => ({
  userId,
  headers: c.req.raw.headers,
  organizationId: c.req.param('id') ?? '',
})

/** `POST /api/organizations/:id/invitations`. */
const handleInvite = async (c: Context, deps: Built): Promise<Response> => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const body = await validateRequest(c, inviteMemberRequestSchema)
  if (!body.success) return body.response
  const { userId } = caller.session
  const invitation = {
    ...body.data,
    waitBeforeMailing: (address: string) => invitationSendWait(c, userId, address),
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(inviteMember(deps.app, deps, changeOf(c, userId), invitation), (outcome) => {
        switch (outcome.kind) {
          case 'invited':
            return shapedJson(c, outcome.invitation, sentInvitationResponseSchema, 201)
          case 'absent':
            return notFound(c)
          case 'invalid':
            return badRequest(c, outcome.message)
          case 'domain':
            return refuseInvitedDomain(c)
          case 'already-member':
          case 'full':
            return refuseOrganizationAct(c, outcome.kind)
          case 'too-many':
            return refuseMailing(c, outcome)
        }
      })
    )
  )
}

/** `GET /api/organizations/:id/invitations`. */
const handleList = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const query = decodeOrValidationResponse(
    c,
    organizationInvitationsQuerySchema,
    c.req.query(),
    'query'
  )
  if (query instanceof Response) return query
  const { limit, offset = 0 } = query
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        listOrganizationInvitations(caller.session.userId, c.req.param('id') ?? '', {
          limit,
          offset,
        }),
        (waiting) =>
          waiting === undefined
            ? notFound(c)
            : shapedJson(c, waiting, waitingInvitationsResponseSchema)
      )
    )
  )
}

/** `DELETE /api/organizations/:id/invitations/:invitationId`. */
const handleCancel = (c: Context, { engine }: Built): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const invitationId = c.req.param('invitationId') ?? ''
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        cancelOrganizationInvitation(engine, changeOf(c, caller.session.userId), invitationId),
        (cancelled) =>
          cancelled ? shapedJson(c, { success: true }, successResponseSchema) : notFound(c)
      )
    )
  )
}

/** Who opened a link or accepts, with the headers that say so. */
const personOf = async (c: Context, deps: Built) => {
  const userId = await accountAtPage(c, deps)
  return userId === undefined ? undefined : { userId, headers: c.req.raw.headers }
}

/** The answer to an acceptance, with the cookies of an account it opened. */
const answerAcceptance = (
  c: Context,
  outcome: Effect.Success<ReturnType<typeof acceptOrganizationInvitation>>
): Response => {
  switch (outcome.kind) {
    case 'joined': {
      const response = shapedJson(
        c,
        { organization: outcome.organization },
        organizationResponseSchema
      )
      outcome.cookies.forEach((cookie) => response.headers.append('set-cookie', cookie))
      return response
    }
    case 'visitor':
      return unauthorized(c)
    case 'absent':
      return notFound(c)
    case 'already-member':
      // The page tells this one from the other 409 by its reason: she has nothing left to accept.
      return shapedJson(
        c,
        {
          success: false,
          message: 'You already belong to this organisation',
          code: ApiErrorCode.CONFLICT,
          reason: outcome.kind,
        },
        organizationRefusalResponseSchema,
        409
      )
    case 'sign-in':
      return conflict(c, 'This address has an account: sign in, then open the link again')
    case 'invalid':
      // A refused password keeps the engine's own code, which the page says in its words.
      return outcome.code === undefined
        ? badRequest(c, outcome.message)
        : c.json({ success: false, message: outcome.message, code: outcome.code }, 400)
  }
}

/** The acceptance's body: empty when somebody signed in sends none. */
const acceptedBody = async (c: Context) => {
  const text = await c.req.raw.clone().text()
  return text.trim() === ''
    ? ({ success: true, data: {} } as const)
    : validateRequest(c, acceptOrganizationInvitationRequestSchema)
}

/** `POST /api/organizations/invitations/:invitationId/accept`. */
const handleAccept = async (c: Context, deps: Built): Promise<Response> => {
  if (heldByKey(c)) return notFound(c)
  const body = await acceptedBody(c)
  if (!body.success) return body.response
  const { token, password, name }: typeof acceptOrganizationInvitationRequestSchema.Type = body.data
  const person = await personOf(c, deps)
  const invitationId = c.req.param('invitationId') ?? ''
  const { app, engine, invitations, authInstance } = deps
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const outcome = yield* acceptOrganizationInvitation(app, engine, {
          invitationId,
          token,
          person,
          password,
          name,
        })
        if (outcome.kind === 'joined' && person === undefined) {
          // effect-promise: total -- it catches its own failure and logs it; the acceptance stands.
          yield* Effect.promise(() => endCarriedGuestSession(authInstance, c.req.raw.headers))
        }
        return answerAcceptance(c, outcome)
      }).pipe(Effect.provideService(Invitations, invitations))
    )
  )
}

/**
 * `GET /join-organization`. To an API key, whoever holds it, no link is open:
 * the invitation is not read to say so.
 */
const handlePage = async (c: Context, deps: Built): Promise<Response> => {
  const link = { invitationId: c.req.query('invitation') ?? '', token: c.req.query('token') ?? '' }
  const { app, engine, invitations } = deps
  if (heldByKey(c)) return answerInvitationPage(c, app, { kind: 'unavailable' }, link)
  const person = await personOf(c, deps)
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(openOrganizationInvitation(app, engine, { ...link, person }), (opened) =>
        answerInvitationPage(c, app, opened, link)
      ).pipe(Effect.provideService(Invitations, invitations))
    )
  )
}

/**
 * Chain the invitation routes, for an app declaring `auth.organizations` only;
 * `honoApp` is returned untouched for every other app.
 */
export const chainOrganizationInvitationRoutes = (
  honoApp: Readonly<Hono>,
  deps: OrganizationInvitationRouteDeps
): Readonly<Hono> => {
  const { app, authInstance, engineOver } = deps
  if (!servesOrganizations(app)) return honoApp
  const built: Built = { ...deps, engine: engineOver(authInstance) }
  const routes = honoApp
    .get('/api/organizations/:id/invitations', (c) => handleList(c))
    .post('/api/organizations/:id/invitations', (c) => handleInvite(c, built))
    .delete('/api/organizations/:id/invitations/:invitationId', (c) => handleCancel(c, built))
    .post('/api/organizations/invitations/:invitationId/accept', (c) => handleAccept(c, built))
  // An app's own page at the path wins, with the same two parameters.
  const drawsItsOwn = app.pages?.some(({ path }) => path === ORGANIZATION_INVITATION_PAGE) === true
  return drawsItsOwn
    ? routes
    : routes
        .use(ORGANIZATION_INVITATION_PAGE, authMiddleware(authInstance))
        .get(ORGANIZATION_INVITATION_PAGE, (c) => handlePage(c, built))
}
