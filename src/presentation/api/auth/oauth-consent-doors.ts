/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The doors a consent goes through, registered ahead of the sign-in library's
 * `/api/auth/*` catch-all.
 *
 * ─── WHAT A CONNECTION MAY DO IS RECORDED WITH ITS CONSENT ──────────────────
 *
 * The consent screen posts the person's choice (`access`: `read` or `full`)
 * beside Allow to the library's `POST /api/auth/oauth2/consent`. The library
 * writes the consent and answers the code; once it has, and before the answer
 * leaves, the choice is recorded on that consent. An account the AI tools let
 * change nothing (in the organisation the consent names, in an app serving
 * several) is recorded `read` whatever was posted, and so is a post with
 * no choice or one the rule does not know (a tab opened before the screen
 * asked, or the library's endpoint called by hand): only `full` itself widens.
 * A choice that cannot be recorded never leaves a
 * wider connection than the person chose: the connection is ended and the
 * request answered as a server error, so the client's code is refused at the
 * token endpoint.
 *
 * ─── ONE DOOR TO CHANGE OR END A CONSENT ────────────────────────────────────
 *
 * The library's `POST /oauth2/delete-consent` and `/oauth2/update-consent`
 * answer exactly as an address the server does not have: deleting a consent
 * there leaves its tokens behind, and changing it there bypasses what the
 * person chose. The connected apps page and its account API end or change a
 * connection, and its tokens, consistently. `GET /oauth2/get-consent`, a read
 * of one consent by id, answers the same 404 for every caller: it told any
 * signed-in account, by its status, whether a consent id exists, and the
 * engine never uses it. `GET /oauth2/get-consents`, a read of the caller's own
 * consents, stays.
 */

import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { recordConsentAnswer } from '@/application/use-cases/auth/ai-client-trail'
import {
  endUnrecordedOAuthConnection,
  recordOAuthConnectionAccess,
} from '@/application/use-cases/auth/oauth-connections'
import { reachOfApproval } from '@/application/use-cases/auth/program-approval'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { chosenConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { aiChangesNothingFor, type AiChangeJudge } from './connected-app-rows'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Context, Hono, Next } from 'hono'

/** The library's consent endpoints that change or delete a consent, closed. */
const CLOSED_CONSENT_PATHS = [
  '/api/auth/oauth2/delete-consent',
  '/api/auth/oauth2/update-consent',
] as const

/** The library's read of one consent by id, closed. */
const CLOSED_CONSENT_READ = '/api/auth/oauth2/get-consent'

/** What the library's router answers an address it does not have: an empty 404. */
const unknownAddress = (): Response => new Response(null, { status: 404, statusText: 'Not Found' })

/** The app, and the judge of an account the AI tools let change nothing (absent: none served). */
interface ConsentDoorDeps {
  readonly app: App
  readonly judge: AiChangeJudge | undefined
}

/** A consent decision as posted: Allow or Deny, the signed query, and the access chosen. */
interface ConsentPost {
  readonly accept: boolean
  readonly clientId: string | undefined
  readonly access: unknown
  /** The organisation named beside Allow, which the library's answer has judged. */
  readonly organizationId: string | undefined
}

/** The fields of a posted body, JSON or form-encoded; empty when it is neither. */
const postedFields = async (request: Request): Promise<Readonly<Record<string, unknown>>> => {
  const text = await request.text().catch(() => '')
  const json = parseJsonText(text)
  if (typeof json === 'object' && json !== null) return json as Record<string, unknown>
  return Object.fromEntries(new URLSearchParams(text))
}

/** Read a consent decision without consuming the request the library reads. */
const readConsentPost = async (request: Request): Promise<ConsentPost> => {
  const fields = await postedFields(request.clone())
  const query = typeof fields['oauth_query'] === 'string' ? fields['oauth_query'] : ''
  const clientId = new URLSearchParams(query).get('client_id') ?? undefined
  // Exactly the library's own test: a boolean `true` (a string is refused there).
  const { organization } = fields
  const organizationId = typeof organization === 'string' ? organization : undefined
  return { accept: fields['accept'] === true, clientId, access: fields['access'], organizationId }
}

/**
 * Record the access the person chose on the consent the library has just
 * written: `read` for an account the AI tools let change nothing. A failure
 * ends the connection, so it is never wider than she chose, and is answered
 * as a server error. An Allow that answered a code then goes on the audit
 * trail as `ai_client.connected`, with the access it recorded.
 */
const recordChoice = (
  { app, judge }: ConsentDoorDeps,
  userId: string,
  post: ConsentPost & { readonly clientId: string; readonly answeredCode: boolean }
) =>
  Effect.gen(function* () {
    const role = yield* getUserRole(userId, app)
    // Judged where the client will work, not where the person happens to be.
    const reach = yield* reachOfApproval(app, userId, post.organizationId)
    const changesNothing = yield* aiChangesNothingFor(judge, { userId, role }).pipe(
      withinReach(reach)
    )
    const access = chosenConnectionAccess(post.access, changesNothing)
    yield* recordOAuthConnectionAccess({
      userId,
      clientId: post.clientId,
      access,
      organizationId: post.organizationId,
    })
    // The Allow on the trail, once its access is recorded, so the entry says what it gave.
    if (post.answeredCode) {
      yield* recordConsentAnswer({ userId, clientId: post.clientId, allowed: true, access })
    }
    return true
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[oauth-consent] the access choice could not be recorded', cause))
    ),
    // effect-swallow: the failure is answered below by ending the connection
    // and a server error, so no wider connection than the person chose stands;
    // the cause is logged above.
    Effect.orElseSucceed(() => false)
  )

/**
 * Whether the library's answer sends the client an authorization code: an
 * Allow that stood, not a request to sign in again first.
 */
const answersWithCode = async (response: Response): Promise<boolean> => {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  const url =
    typeof body === 'object' && body !== null && 'url' in body && typeof body.url === 'string'
      ? URL.parse(body.url, 'http://localhost')
      : null
  return url?.searchParams.has('code') ?? false
}

/** End the connection a choice could not be recorded on; a failure here is logged. */
const endUnrecordedConnection = (userId: string, clientId: string) =>
  endUnrecordedOAuthConnection(userId, clientId).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[oauth-consent] the unrecorded connection could not end', cause))
    ),
    // effect-swallow: the request is answered as a server error either way; the cause is logged above.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * The middleware recording a consent's access, around the library's consent
 * endpoint. The person is read BEFORE the library writes anything: a consent
 * the library wrote and the engine could not attribute would keep no choice
 * (read as `read`, the fail-safe answer), and the client's next authorization
 * would reuse it without asking. A session read that fails here fails the request before any
 * consent exists; no session means the library refuses it too.
 */
const recordConsentAccess =
  (authInstance: Readonly<ReturnType<typeof createAuthInstance>>, deps: ConsentDoorDeps) =>
  async (c: Context, next: Next): Promise<void> => {
    if (c.req.method !== 'POST') return next()
    const post = await readConsentPost(c.req.raw)
    const { clientId } = post
    if (!post.accept || clientId === undefined) return next()
    const session = await authInstance.api.getSession({ headers: c.req.raw.headers })
    await next()
    const userId = session?.user.id
    if (userId === undefined || c.res.status !== 200) return
    const answeredCode = await answersWithCode(c.res)
    if (await runDomainPromise(c, recordChoice(deps, userId, { ...post, clientId, answeredCode })))
      return
    await runDomainPromise(c, endUnrecordedConnection(userId, clientId))
    replaceResponse(c, toErrorResponse(c, new Error('The connection access could not be recorded')))
  }

/**
 * Chain the consent doors onto the Hono app, ahead of the library's catch-all.
 *
 * @param honoApp - Hono application instance
 * @param authInstance - the app's sign-in library instance
 * @param deps - the app configuration, and the judge of an account the AI tools let change nothing
 * @returns the Hono app with the doors chained
 */
export const setupOauthConsentDoors = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  deps: ConsentDoorDeps
): Readonly<Hono> =>
  CLOSED_CONSENT_PATHS.reduce(
    (routes, path) => routes.post(path, unknownAddress),
    honoApp
      .use('/api/auth/oauth2/consent', recordConsentAccess(authInstance, deps))
      .get(CLOSED_CONSENT_READ, unknownAddress)
  )
