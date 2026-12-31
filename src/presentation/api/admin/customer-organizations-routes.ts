/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisations of an app declaring `auth.organizations`, for
 * staff. The `/api/admin/*` guard answers 404 to anyone else; without the block
 * none of these routes is registered, so staff get the same.
 *
 *   - `GET /api/admin/organizations` and `GET /api/admin/organizations/:id`:
 *     every one of them a page at a time, and one. Admin read-registry entries,
 *     so an assistant of an administrator reads them too.
 *   - `GET /api/admin/organizations/:id/members`: the people of one. Written
 *     here and in no registry, which is what makes an assistant's tool: no
 *     program reads who belongs to a customer.
 *   - `POST /api/admin/organizations/:id/close` and `/erase`: end one, its name
 *     typed again. The editor-only writes (`admin-editor-writes.ts`) refuse
 *     them to read-only staff.
 *
 * The last three are for a person signed in: any API key gets the 404 of an
 * organisation that does not exist. A connected program opens no session here.
 */

import { Effect } from 'effect'
import { CUSTOMER_ORGANIZATIONS_READ_OPERATIONS } from '@/application/use-cases/admin/admin-read-registry'
import {
  organizationPeopleQuerySchema,
  organizationsWindowOf,
} from '@/application/use-cases/admin/customer-organizations-read-operations'
import {
  phraseEndingHeldBack,
  phraseErasureRefusal,
  type EndingHeldBack,
  type UnfinishedErasure,
} from '@/application/use-cases/admin/erasure-refusal-words'
import {
  closeOrganizationAsStaff,
  eraseOrganizationAsStaff,
  type StaffEnding,
} from '@/application/use-cases/auth/end-organization-as-staff'
import { listOrganizationMembersForStaff } from '@/application/use-cases/auth/organization-members'
import { roadRecordWriter } from '@/application/use-cases/signatures/road-record-writer'
import {
  eraseOrganizationResponseSchema,
  staffOrganizationMembersResponseSchema,
  type organizationErasureRefusalResponseSchema,
  type passkeyNeededResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import {
  closeOrganizationRequestSchema,
  closeOrganizationResponseSchema,
} from '@/domain/models/api/auth/organizations'
import { ApiErrorCode } from '@/domain/models/api/error'
import { isKeySession } from '@/domain/models/app/auth/api-key-scope-service'
import { reachOfStaff } from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { publishReach } from '@/infrastructure/logging/request-effect'
import {
  chainAdminReadRoutes,
  preferredLanguageOf,
} from '@/presentation/api/admin/read-operation-routes'
import { badRequest, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { decodeOrValidationResponse } from '@/presentation/api/runtime/effect-validator'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import type { App } from '@/domain/models/app'
import type { Schema } from 'effect'
import type { Context, Hono, Next } from 'hono'

const organizationOf = (c: Context): string => c.req.param('id') ?? ''

/** The session of the person asking; `undefined` for an API key, whatever its holder may do. */
const personAsking = (c: Context) => {
  const session = getSessionContext(c)
  return isKeySession(session) ? undefined : session
}

/** `GET /api/admin/organizations/:id/members`. */
const handleMembers = (c: Context): Promise<Response> | Response => {
  if (personAsking(c) === undefined) return notFound(c)
  const query = decodeOrValidationResponse(c, organizationPeopleQuerySchema, c.req.query(), 'query')
  if (query instanceof Response) return query
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        listOrganizationMembersForStaff(organizationOf(c), organizationsWindowOf(query)),
        (people) =>
          people === undefined
            ? notFound(c)
            : shapedJson(c, people, staffOrganizationMembersResponseSchema)
      )
    )
  )
}

/** The end of one as a person asks for it, or the answer that replaces her request. */
const endingOf = async (c: Context): Promise<StaffEnding | Response> => {
  const person = personAsking(c)
  if (person === undefined) return notFound(c)
  const body = await validateRequest(c, closeOrganizationRequestSchema)
  if (!body.success) return body.response
  return {
    organizationId: organizationOf(c),
    typedName: body.data.name,
    userId: person.userId,
    sessionId: person.id,
  }
}

/** The administrator asking, and the language her browser remembers. */
const readerOf = (c: Context, ending: StaffEnding) => ({
  actorUserId: ending.userId,
  ...preferredLanguageOf(c),
})

/** Why nothing ran: no such organisation, another name, or a passkey to use first. */
const answerHeldBack = (
  c: Context,
  app: App,
  ending: StaffEnding,
  kind: 'absent' | EndingHeldBack
) => {
  if (kind === 'absent') return Effect.succeed(notFound(c))
  return Effect.map(phraseEndingHeldBack(app, readerOf(c, ending), kind), (message): Response => {
    if (kind === 'other-name') return badRequest(c, message)
    const refusal: Schema.Schema.Type<typeof passkeyNeededResponseSchema> = {
      success: false,
      code: ApiErrorCode.FORBIDDEN,
      reason: 'passkey-needed',
      message,
    }
    return c.json(refusal, 403)
  })
}

/** `POST /api/admin/organizations/:id/close`. */
const handleClose = async (c: Context, app: App): Promise<Response> => {
  const ending = await endingOf(c)
  if (ending instanceof Response) return ending
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(
        closeOrganizationAsStaff({ app, writer: roadRecordWriter }, ending),
        (outcome) =>
          outcome.kind === 'closed'
            ? Effect.succeed(
                shapedJson(
                  c,
                  { closedAt: outcome.closedAt.toISOString() },
                  closeOrganizationResponseSchema
                )
              )
            : answerHeldBack(c, app, ending, outcome.kind)
      )
    )
  )
}

/** The 409 of an erasure that did not finish, worded for the administrator who asked. */
const answerUnfinished = (c: Context, app: App, ending: StaffEnding, erasure: UnfinishedErasure) =>
  Effect.map(phraseErasureRefusal(app, readerOf(c, ending), erasure), (words): Response => {
    const refusal: Schema.Schema.Type<typeof organizationErasureRefusalResponseSchema> = {
      success: false,
      code: ApiErrorCode.CONFLICT,
      ...words,
    }
    return c.json(refusal, 409)
  })

/** `POST /api/admin/organizations/:id/erase`. */
const handleErase = async (c: Context, app: App): Promise<Response> => {
  const ending = await endingOf(c)
  if (ending instanceof Response) return ending
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(
        eraseOrganizationAsStaff({ app, writer: roadRecordWriter }, ending),
        (outcome) => {
          switch (outcome.kind) {
            case 'erased':
              return Effect.succeed(
                shapedJson(c, { status: 'erased' }, eraseOrganizationResponseSchema)
              )
            case 'absent':
            case 'other-name':
            case 'passkey-needed':
              return answerHeldBack(c, app, ending, outcome.kind)
            case 'held':
            case 'open':
            case 'out-of-reach':
            case 'unfinished':
              return answerUnfinished(c, app, ending, outcome)
          }
        }
      )
    )
  )
}

/**
 * Whoever the console admits, signed in herself, reads every organisation here.
 * Read-only staff are not administrators, so nothing else kept apart for a
 * customer (its records, its runs) is theirs; which customers there are and who
 * belongs to them is. A key keeps what it reaches, and the acts are untouched.
 */
const readsEveryOne =
  (app: App) =>
  async (c: Context, next: Next): Promise<void> => {
    // `HEAD` is served by the routes of `GET`, so it reads what they read.
    const reads = c.req.method === 'GET' || c.req.method === 'HEAD'
    if (reads && personAsking(c) !== undefined) publishReach(c, reachOfStaff(app))
    await next()
  }

/** Chain them, on an app serving organisations only. */
export const chainAdminCustomerOrganizationsRoutes = (honoApp: Hono, app: App): Hono => {
  if (servesOrganizations(app)) honoApp.use('/api/admin/organizations/*', readsEveryOne(app))
  const reads = chainAdminReadRoutes(honoApp, app, CUSTOMER_ORGANIZATIONS_READ_OPERATIONS)
  return servesOrganizations(app)
    ? reads
        .get('/api/admin/organizations/:id/members', handleMembers)
        .post('/api/admin/organizations/:id/close', (c) => handleClose(c, app))
        .post('/api/admin/organizations/:id/erase', (c) => handleErase(c, app))
    : reads
}
