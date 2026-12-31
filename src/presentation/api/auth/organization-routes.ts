/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `/api/organizations*` — a person's own customer organisations, in an app
 * declaring `auth.organizations`. Without the block nothing is registered here
 * and every address answers as one nobody serves.
 *
 * - `GET /api/organizations`: hers, the one she works in, whether she may open one.
 * - `POST /api/organizations`: open one, with the record describing it.
 * - `PATCH /api/organizations/:id`: rename one she owns.
 * - `POST /api/organizations/active`: choose the one she works in, and be told
 *   which page to open there.
 * - its people (`organization-member-routes.ts`) and the API keys working in it
 *   (`organization-api-key-routes.ts`);
 * - exporting and closing it (`organization-lifecycle-routes.ts`).
 *
 * The invitations to one are chained with the other auth routes, where the
 * mailer is (`organization-invitation-routes.ts`), behind the session
 * middleware registered here for every address under `/api/organizations`.
 *
 * A visitor gets 401. An organisation she does not belong to, one that does
 * not exist and an act her role there does not allow get one and the same 404,
 * which is also every answer to an API key: it works in the one it was made for.
 * Choosing one that closed while she belonged to it says so beside its 404.
 * 400 says a body is malformed, 409 that she reached the operator's number. A
 * value of the record given with an opening is refused as an ordinary create of
 * its table refuses it.
 */

import { Data, Effect } from 'effect'
import { getCookie } from 'hono/cookie'
import { phraseOwnerWithoutAccount } from '@/application/use-cases/admin/field-refusal-words'
import {
  belongedWhenClosed,
  chooseOrganization,
  listMyOrganizations,
  renameOrganization,
} from '@/application/use-cases/auth/customer-organizations'
import { openOrganization } from '@/application/use-cases/auth/open-organization'
import { pageOpenedInOrganization } from '@/application/use-cases/auth/organization-next-page'
import { isSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import {
  workInOrganizationRequestSchema,
  workInOrganizationResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import {
  createOrganizationRequestSchema,
  myOrganizationsResponseSchema,
  organizationResponseSchema,
  renameOrganizationRequestSchema,
} from '@/domain/models/api/auth/organizations'
import { ApiErrorCode } from '@/domain/models/api/error'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { LANGUAGE_PREFERENCE_COOKIE } from '@/domain/models/app/languages/language-detection'
import { authMiddleware } from '@/presentation/api/middleware/auth'
import { DRAWN_FOR_HEADER, noteWorkingIn } from '@/presentation/api/middleware/session-mark'
import { formatValidationError } from '@/presentation/api/middleware/validation'
import { badRequest, conflict, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { noWayBackSentence } from '@/presentation/api/runtime/organization-changed'
import { saysRulesInPageLanguage } from '@/presentation/api/runtime/rule-refusal-language'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
  shapedJson,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { chainOrganizationApiKeyRoutes } from './organization-api-key-routes'
import { requirePerson } from './organization-caller'
import { chainOrganizationLifecycleRoutes } from './organization-lifecycle-routes'
import { chainOrganizationMemberRoutes } from './organization-member-routes'
import { refuseClosedOrganization } from './organization-refusal'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { organizationOwnerUnknownResponseSchema } from '@/domain/models/api/auth/organization-surfaces'
import type { OrganizationMembership } from '@/domain/models/api/auth/organizations'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Schema } from 'effect'
import type { Context, Hono } from 'hono'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/** One organisation as the contract answers it, or the 404 that names no reason. */
const answerOrganization = (
  c: Context,
  organization: OrganizationMembership | undefined,
  status = 200
): Response =>
  organization === undefined
    ? notFound(c)
    : shapedJson(c, { organization }, organizationResponseSchema, status)

/** `GET /api/organizations`. */
const handleListMine = (c: Context, app: App): Promise<Response> | Response => {
  const auth = requirePerson(c)
  if (!auth.ok) return auth.response
  const caller = {
    ...auth.session,
    activeOrganizationId: getSessionContext(c)?.activeOrganizationId,
  }
  return runHandlerEffect(
    c,
    respondWith(c, listMyOrganizations(app, caller), myOrganizationsResponseSchema)
  )
}

/** The refusal of an owner whose address has no account, said under its field in the reader's language. */
const ownerWithoutAccount = (c: Context, app: App, actorUserId: string) => {
  const preferredLanguage = getCookie(c, LANGUAGE_PREFERENCE_COOKIE)
  const request = { actorUserId, ...(preferredLanguage === undefined ? {} : { preferredLanguage }) }
  return Effect.map(phraseOwnerWithoutAccount(app, request), (errors): Response => {
    const refusal: Schema.Schema.Type<typeof organizationOwnerUnknownResponseSchema> = {
      success: false,
      code: ApiErrorCode.BAD_REQUEST,
      reason: 'no-account',
      message: 'This address has no account in the app',
      errors,
    }
    return c.json(refusal, 400)
  })
}

type Opening = Effect.Success<ReturnType<typeof openOrganization>>

/** The answer to an opening: the organisation, or the refusal. */
const answerOpening = (
  c: Context,
  outcome: Exclude<Opening, { readonly kind: 'no-account' }>
): Response => {
  switch (outcome.kind) {
    case 'opened':
      return answerOrganization(c, outcome.organization, 201)
    case 'refused':
      return notFound(c)
    case 'at-limit':
      return conflict(c, 'This account already belongs to as many organisations as it may')
    case 'no-table':
      return badRequest(c, 'This app keeps no record describing an organisation')
    case 'undeclared':
      return badRequest(c, `Field '${outcome.field}' is not declared on this table`)
  }
}

/** `POST /api/organizations`. */
const handleOpen = async (c: Context, app: App, engine: OrganizationEngine): Promise<Response> => {
  const auth = requirePerson(c)
  if (!auth.ok) return auth.response
  const body = await validateRequest(c, createOrganizationRequestSchema)
  if (!body.success) return body.response
  const opening = {
    app,
    ...auth.session,
    headers: c.req.raw.headers,
    name: body.data.name,
    record: body.data.record,
    owner: body.data.owner,
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(openOrganization(engine, opening), (outcome) => {
        if (outcome.kind === 'no-account') return ownerWithoutAccount(c, app, opening.userId)
        // One opened for herself is the one she works in; one opened for somebody else moves nobody.
        if (outcome.kind === 'opened' && opening.owner === undefined) {
          noteWorkingIn(c, outcome.organization.id)
        }
        return Effect.succeed(answerOpening(c, outcome))
      }).pipe(
        // A value its field refuses is answered as an ordinary create answers it.
        Effect.catchTags({
          FieldValidationError: (error) => Effect.succeed(formatValidationError(error, c)),
          FieldFormatError: (error) => Effect.succeed(formatValidationError(error, c)),
          FieldPermissionError: (error) => Effect.succeed(formatValidationError(error, c)),
          FieldStorageError: (error) => Effect.succeed(formatValidationError(error, c)),
        })
      )
    )
  )
}

/** `PATCH /api/organizations/:id`. */
const handleRename = async (c: Context, engine: OrganizationEngine): Promise<Response> => {
  const auth = requirePerson(c)
  if (!auth.ok) return auth.response
  const body = await validateRequest(c, renameOrganizationRequestSchema)
  if (!body.success) return body.response
  const change = {
    userId: auth.session.userId,
    headers: c.req.raw.headers,
    organizationId: c.req.param('id') ?? '',
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(renameOrganization(engine, change, body.data.name), (renamed) =>
        answerOrganization(c, renamed)
      )
    )
  )
}

/** What the organisation routes are built with, beside the app and its accounts. */
export interface OrganizationRouteDeps {
  readonly engineOver: (auth: AuthInstance) => OrganizationEngine
  /** The router's own session reader, which every page is judged with. */
  readonly getSession?: ((headers: Headers) => Promise<SessionInfo | undefined>) | undefined
}

/** The page's reader could not be read. */
class ChoosingReaderError extends Data.TaggedError('ChoosingReaderError')<{
  readonly cause: unknown
}> {}

/** The page she names, and she as pages are judged for her; nothing when she named none. */
const pageLeft = (
  c: Context,
  page: string | undefined,
  getSession: OrganizationRouteDeps['getSession']
) =>
  page === undefined
    ? Effect.undefined
    : Effect.map(
        Effect.tryPromise({
          try: async () => getSession?.(c.req.raw.headers),
          catch: (cause) => new ChoosingReaderError({ cause }),
        }),
        (reader) => ({ page, reader })
      )

/**
 * `POST /api/organizations/active`. A page names the address it is on, and is
 * told where to go next; an address of another site changes nothing.
 */
const handleChoose = async (
  c: Context,
  app: App,
  {
    engine,
    getSession,
  }: { readonly engine: OrganizationEngine } & Pick<OrganizationRouteDeps, 'getSession'>
): Promise<Response> => {
  const auth = requirePerson(c)
  if (!auth.ok) return auth.response
  const body = await validateRequest(c, workInOrganizationRequestSchema)
  if (!body.success) return body.response
  const { page } = body.data
  if (page !== undefined && !isSafeRedirectPath(page)) {
    return badRequest(c, 'The page must be a path of this app')
  }
  const change = {
    userId: auth.session.userId,
    headers: c.req.raw.headers,
    organizationId: body.data.organization,
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        // Read first: a choice that stood is never answered as a failure for want of it.
        const left = yield* pageLeft(c, page, getSession)
        const chosen = yield* chooseOrganization(engine, change)
        if (chosen === undefined) {
          const said = noWayBackSentence(c, app)
          return (yield* belongedWhenClosed(change))
            ? refuseClosedOrganization(c, said)
            : notFound(c, said)
        }
        noteWorkingIn(c, chosen.id)
        const next =
          left === undefined
            ? {}
            : { opens: yield* pageOpenedInOrganization(app, left.reader, chosen, left.page) }
        return shapedJson(c, { organization: chosen, ...next }, workInOrganizationResponseSchema)
      })
    )
  )
}

/**
 * Chain the organisation routes, for an app declaring `auth.organizations`
 * only; `honoApp` is returned untouched for every other app.
 */
export const chainOrganizationRoutes = (
  honoApp: Hono,
  app: App,
  auth: AuthInstance | undefined,
  { engineOver, getSession }: OrganizationRouteDeps
): Hono => {
  if (auth === undefined || !servesOrganizations(app)) return honoApp
  const engine = engineOver(auth)
  const readSession = authMiddleware(auth)
  const own = honoApp
    // A key made from a page works in the organisation its maker works in: the
    // session is read there too, so a page drawn in another one makes none.
    .use('/api/auth/api-key/create', (c, next) =>
      c.req.header(DRAWN_FOR_HEADER) === undefined ? next() : readSession(c, next)
    )
    .use('/api/organizations', authMiddleware(auth))
    .use('/api/organizations/*', authMiddleware(auth))
    // The record given with an opening is judged by its table's rules.
    .use('/api/organizations', saysRulesInPageLanguage(app))
    .get('/api/organizations', (c) => handleListMine(c, app))
    .post('/api/organizations', (c) => handleOpen(c, app, engine))
    .post('/api/organizations/active', (c) => handleChoose(c, app, { engine, getSession }))
    .patch('/api/organizations/:id', (c) => handleRename(c, engine))
  return chainOrganizationLifecycleRoutes(
    chainOrganizationApiKeyRoutes(chainOrganizationMemberRoutes(own, app)),
    app
  )
}
