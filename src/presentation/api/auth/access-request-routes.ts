/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Access requests (`auth.accessRequests`) over HTTP:
 *
 *   POST   /api/auth/access-requests              make one (202 `{ id }`)
 *   GET    /api/auth/access-requests              list (an approver: every pending one; anyone else: her own)
 *   DELETE /api/auth/access-requests/:id          withdraw one's own
 *   POST   /api/auth/access-requests/:id/approve  decide
 *   POST   /api/auth/access-requests/:id/decline  decide
 *   GET|POST /api/auth/access-requests/email      an emailed decision link ({@link ACCESS_REQUEST_EMAIL_PATH})
 *
 * WHO CALLS is resolved here, from the credential the request carries:
 *
 *  - a session cookie is a person (and an impersonation is flagged as one,
 *    so it may neither make, withdraw nor decide); how it was opened is read
 *    with it, for an app that requires a passkey of its administrators;
 *  - an API key alone is its owner, and may only list;
 *  - an `Authorization` header (a bearer session token, an OAuth access
 *    token) is answered as no credential: no MCP tool and no OAuth scope
 *    reaches these routes;
 *  - the account gate, mounted ahead of every route, has already dropped a
 *    credential it holds back (compulsory two-factor, network rules, allowed
 *    domains), so a held caller is answered as no caller.
 *
 * Every refusal of who is calling is `404`, the body every unknown route
 * answers, so the routes reveal nothing to someone who may not use them. An
 * app that does not declare `auth.accessRequests` answers `404` everywhere.
 *
 * An approval is published to the security-event stream as
 * `auth.access_request.approved` AFTER its audit entry was stored (the
 * use-case returns only then), and an approved role closes the requester's
 * live connections, as an administrator's role change does.
 */

import { Effect } from 'effect'
import { Invitations as InvitationsService } from '@/application/ports/services/invitations'
import { decideAccessRequest } from '@/application/use-cases/auth/access-request-decision'
import {
  listAccessRequests,
  makeAccessRequest,
  withdrawAccessRequest,
  type AccessRequestCaller,
} from '@/application/use-cases/auth/access-request-programs'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  accessRequestAcceptedSchema,
  accessRequestDecidedSchema,
  accessRequestListSchema,
  accessRequestWithdrawnSchema,
  makeAccessRequestBodySchema,
} from '@/domain/models/api/auth/access-requests'
import { sessionAdmitsSurface } from '@/domain/models/app/auth/api-key-scope-service'
import { logError } from '@/infrastructure/logging/logger'
import { resolvesKeyThroughLibrary } from '@/presentation/api/middleware/request-credential'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { chainAccessRequestLinkRoutes } from './access-request-email-routes'
import {
  afterDecision,
  type AccessRequestRequirements,
  type AccessRequestRouteDeps,
} from './access-request-route-deps'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { AccessRequestAnswer } from '@/application/use-cases/auth/access-request-settle'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

const BASE_PATH = '/api/auth/access-requests'

/** The session a request carries, as far as these routes read it. */
interface SessionEnvelope {
  readonly user?: {
    readonly id?: string
    readonly name?: string
    readonly isAnonymous?: boolean | null
  }
  readonly session?: {
    readonly impersonatedBy?: string | null
    readonly signInMethod?: string | null
    readonly apiKeyScope?: ApiKeyScopeAnswer
  }
}

/** The session the request's cookie or API key resolves to, or `null`. */
const sessionOf = (c: Context, deps: AccessRequestRouteDeps): Promise<SessionEnvelope | null> =>
  deps.authInstance.api
    .getSession({ headers: c.req.raw.headers })
    .then((found) => found as SessionEnvelope | null)
    .catch((error: unknown) => {
      // A session that cannot be read is no session: the caller is answered as nobody.
      logError('[auth] an access-request route could not read the session', error)
      return null
    })

/** Whether the session is an administrator acting as its account. */
const isActingAs = (found: SessionEnvelope): boolean =>
  typeof found.session?.impersonatedBy === 'string' && found.session.impersonatedBy !== ''

/** The caller a resolved session names, or `undefined` when it names nobody. */
const callerOf = (c: Context, found: SessionEnvelope | null): AccessRequestCaller | undefined => {
  const user = found?.user
  // A guest account asks for nothing, and a key minted for other surfaces than
  // the API is no credential here: both are answered as nobody.
  if (found === null || user?.id === undefined || user.isAnonymous === true) return undefined
  if (!sessionAdmitsSurface(found.session, 'api')) return undefined
  return {
    id: user.id,
    name: user.name ?? '',
    role: undefined,
    signInMethod: found.session?.signInMethod,
    credential: resolvesKeyThroughLibrary(c) ? 'api-key' : 'session',
    impersonated: isActingAs(found),
  }
}

/** The caller, or `undefined` for no usable credential (see the module header). */
const resolveCaller = async (
  c: Context,
  deps: AccessRequestRouteDeps
): Promise<AccessRequestCaller | undefined> =>
  // A bearer session token or an OAuth access token is answered as no credential.
  (c.req.header('authorization') ?? '') === '' ? callerOf(c, await sessionOf(c, deps)) : undefined

/** The caller with her role, read as every permission check reads it. */
const withRole = (caller: AccessRequestCaller, app: App) =>
  getUserRole(caller.id, app).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[auth] an access-request caller role could not be read', cause))
    ),
    // effect-swallow: logged above; a caller whose role cannot be read holds no role, so she may neither ask nor decide.
    Effect.orElseSucceed(() => undefined),
    Effect.map((role): AccessRequestCaller => ({ ...caller, role }))
  )

/** The refusal envelope of a use-case answer that is not a success. */
const refusalOf = (c: Context, message: string, code: string, status: 400 | 409 | 429 | 503) =>
  c.json({ success: false, message, code }, status)

/** A use-case answer that is a success. */
type Success = Extract<
  AccessRequestAnswer,
  { readonly status: 'accepted' | 'listed' | 'decided' | 'ok' }
>

/** A use-case answer that is not a success. */
type Refusal = Exclude<AccessRequestAnswer, Success>

const SUCCESSES: ReadonlySet<AccessRequestAnswer['status']> = new Set([
  'accepted',
  'listed',
  'decided',
  'ok',
])

const isSuccess = (answer: AccessRequestAnswer): answer is Success => SUCCESSES.has(answer.status)

/** The HTTP refusal for a use-case answer that is not a success. */
const refusalResponse = (c: Context, answer: Refusal): Response => {
  switch (answer.status) {
    case 'not-found':
      return notFound(c)
    case 'conflict':
      // An approval the last-administrator rule refused says so; otherwise it was decided already.
      return refusalOf(c, answer.message ?? 'This request was already decided.', 'CONFLICT', 409)
    case 'unavailable':
      return refusalOf(c, answer.message, 'SERVICE_UNAVAILABLE', 503)
    case 'refused':
      return refusalOf(c, answer.message, 'VALIDATION_ERROR', 400)
    case 'too-many':
      return refusalOf(c, 'Too many access requests. Try again later.', 'RATE_LIMITED', 429)
  }
}

/** The HTTP answer for a use-case's answer, every success shaped by its wire schema. */
const toResponse = (c: Context, answer: AccessRequestAnswer): Response => {
  if (!isSuccess(answer)) return refusalResponse(c, answer)
  switch (answer.status) {
    case 'accepted':
      return shapedJson(c, { id: answer.id }, accessRequestAcceptedSchema, 202)
    case 'listed':
      return shapedJson(c, { items: answer.items }, accessRequestListSchema)
    case 'decided':
      return shapedJson(c, { decision: answer.decision }, accessRequestDecidedSchema)
    case 'ok':
      return shapedJson(c, { success: true }, accessRequestWithdrawnSchema)
  }
}

/** Run one route's program for the resolved caller, every failure answered sanitized. */
const run = async (
  c: Context,
  deps: AccessRequestRouteDeps,
  program: (
    caller: AccessRequestCaller
  ) => Effect.Effect<AccessRequestAnswer, unknown, AccessRequestRequirements>
): Promise<Response> => {
  const caller = await resolveCaller(c, deps)
  if (caller === undefined) return notFound(c)
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const answer = yield* program(yield* withRole(caller, deps.app))
        yield* afterDecision(deps, answer)
        return toResponse(c, answer)
      }).pipe(Effect.provideService(InvitationsService, deps.invitations))
    )
  )
}

/** `POST /api/auth/access-requests`: the caller first, then the body she sent. */
const makeHandler = (deps: AccessRequestRouteDeps) => async (c: Context) => {
  if ((await resolveCaller(c, deps)) === undefined) return notFound(c)
  const body = await validateRequest(c, makeAccessRequestBodySchema)
  if (!body.success) return body.response
  return run(c, deps, (caller) => makeAccessRequest({ app: deps.app, caller, body: body.data }))
}

/** `POST /api/auth/access-requests/:id/approve|decline`. */
const decideHandler =
  (deps: AccessRequestRouteDeps, decision: 'approve' | 'decline') => (c: Context) =>
    run(c, deps, (caller) =>
      decideAccessRequest({
        app: deps.app,
        caller,
        id: c.req.param('id') ?? '',
        decision,
        mailer: deps.emailHandlers,
      })
    )

/**
 * Chain the access-request routes ahead of the auth library's catch-all; an
 * app that does not declare `auth.accessRequests` gets none of them.
 */
export const chainAccessRequestRoutes = (
  honoApp: Readonly<Hono>,
  deps: Omit<AccessRequestRouteDeps, 'invitations'> & {
    readonly invitations: InvitationServices | undefined
  }
): Readonly<Hono> => {
  const { invitations } = deps
  if (deps.app.auth?.accessRequests === undefined || invitations === undefined) return honoApp
  const full: AccessRequestRouteDeps = { ...deps, invitations }
  return chainAccessRequestLinkRoutes(honoApp, full)
    .post(BASE_PATH, makeHandler(full))
    .get(BASE_PATH, (c) => run(c, full, (caller) => listAccessRequests({ app: full.app, caller })))
    .delete(`${BASE_PATH}/:id`, (c) =>
      run(c, full, (caller) =>
        withdrawAccessRequest({ app: full.app, caller, id: c.req.param('id') ?? '' })
      )
    )
    .post(`${BASE_PATH}/:id/approve`, decideHandler(full, 'approve'))
    .post(`${BASE_PATH}/:id/decline`, decideHandler(full, 'decline'))
}
