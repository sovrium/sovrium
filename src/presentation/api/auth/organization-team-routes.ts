/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium organization-team route adapters.
 *
 * The Better Auth organization plugin exposes team CRUD under
 * `/api/auth/organization/*`. Sovrium's group-management API contract differs
 * from the raw plugin in two small ways, so a thin interception layer is
 * registered BEFORE the Better Auth catch-all:
 *
 *  1. **Envelope shape** — Better Auth's `list-teams` and `list-team-members`
 *     return a bare JSON array. Sovrium's API returns `{ teams: [...] }` and
 *     `{ members: [...] }` envelopes for forward-compatibility (pagination
 *     metadata can be added later without breaking clients).
 *
 *  2. **Missing endpoints** — Better Auth has no `get-team` (single team by
 *     id) and names team deletion `remove-team`. Sovrium exposes `get-team`
 *     and `delete-team` as part of its stable group-management surface.
 *
 * `delete-team` delegates to Better Auth's `remove-team` by rewriting the
 * request path, so all RBAC / validation stays in the plugin. `get-team`
 * reads the team row directly after confirming a valid session.
 *
 * Every handler is gated on a valid session — an unauthenticated request to
 * any team endpoint returns 401 (consistent with the rest of the org plugin).
 */

import { Data, Effect } from 'effect'
import { type Context, type Hono } from 'hono'
import {
  breachedTeamCapacity,
  isExistingTeamMember,
  listManagedTeamMembers,
  readOrganizationTeam,
} from '@/application/use-cases/auth/organization-teams'
import { teamMembersResponseSchema, teamResponseSchema } from '@/domain/models/api/auth/auth'
import { requireAdminCaller } from '@/presentation/api/auth/admin-invitation-guard'
import { notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
  shapedJson,
} from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/** Standard 401 body for unauthenticated team-API requests. */
const unauthorized = { message: 'Authentication required' }

/** Better Auth did not answer the add a team route forwarded to it. */
class TeamForwardError extends Data.TaggedError('TeamForwardError')<{
  readonly cause: unknown
}> {}

/**
 * Forward a request to the Better Auth handler under a (possibly rewritten)
 * path. Used so `delete-team` can reuse the plugin's `remove-team` route.
 */
const forwardToBetterAuth = async (
  authInstance: AuthInstance,
  request: Request,
  rewrittenPath?: string
): Promise<Response> => {
  if (!rewrittenPath) return authInstance.handler(request)

  const url = new URL(request.url)
  url.pathname = rewrittenPath
  const body = await request.clone().arrayBuffer()
  return authInstance.handler(
    new Request(url.toString(), {
      method: request.method,
      headers: request.headers,
      body: body.byteLength > 0 ? body : undefined,
    })
  )
}

/**
 * Re-issue a Better Auth list response with a single-key envelope.
 *
 * Better Auth's `list-teams` / `list-team-members` return a bare JSON array;
 * Sovrium wraps it as `{ [key]: [...] }`. A non-200 or non-array response is
 * forwarded untouched.
 */
const envelopeListResponse = async (
  authInstance: AuthInstance,
  c: Context,
  key: 'teams' | 'members'
): Promise<Response> => {
  const response = await authInstance.handler(c.req.raw)
  if (response.status !== 200) return response
  const data = await response
    .clone()
    .json()
    .catch(() => undefined)
  if (!Array.isArray(data)) return response
  return c.json({ [key]: data }, 200)
}

/**
 * Handle `GET /get-team` — single team lookup with no native Better Auth
 * equivalent. Returns 401 without a session, 400 without `teamId`, 404 when
 * the team is absent or belongs to another organization.
 */
const handleGetTeam = async (authInstance: AuthInstance, c: Context): Promise<Response> => {
  const session = await authInstance.api
    .getSession({ headers: c.req.raw.headers })
    .catch(() => undefined)
  if (!session) return c.json(unauthorized, 401)

  const teamId = c.req.query('teamId')
  if (!teamId) {
    return c.json({ message: 'teamId query parameter is required' }, 400)
  }

  // The organization scoping moved INTO the port: `findTeamById` answers
  // `undefined` for a team belonging to another organization exactly as it does
  // for one that does not exist, so the 404 below covers both without this
  // handler naming a tenant id.
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(readOrganizationTeam(teamId), (team) =>
        team
          ? shapedJson(
              c,
              {
                ...team,
                createdAt: team.createdAt.toISOString(),
                updatedAt: team.updatedAt.toISOString(),
              },
              teamResponseSchema
            )
          : c.json(notFoundBody('Team not found'), 404)
      )
    )
  )
}

/**
 * Handle `GET /list-team-members` with an administrator fallback.
 *
 * Better Auth scopes `listTeamMembers` to team members only — a caller who is
 * not on the team gets a 400 `USER_IS_NOT_A_MEMBER_OF_THE_TEAM`. Sovrium's
 * group-management contract additionally lets an administrator list any team's
 * members (they manage every group). When Better Auth rejects an administrator
 * with that specific error, fall back to a direct membership query so they see
 * the team roster.
 *
 * Who is an administrator is read from the account, by the guard every group
 * change asks ({@link requireAdminCaller}). Anyone else keeps the library's own
 * answer.
 *
 * All other responses (200 success, 401 unauthenticated, other errors) are
 * forwarded through `envelopeListResponse` untouched.
 */
const handleListTeamMembers = async (
  authInstance: AuthInstance,
  c: Context,
  app: App
): Promise<Response> => {
  const enveloped = await envelopeListResponse(authInstance, c, 'members')
  if (enveloped.status !== 400) return enveloped

  const errorBody = await enveloped
    .clone()
    .json()
    .catch(() => undefined)
  const code = (errorBody as { code?: unknown } | undefined)?.code
  if (code !== 'USER_IS_NOT_A_MEMBER_OF_THE_TEAM') return enveloped

  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const caller = yield* requireAdminCaller(authInstance, c, app)
        if (caller instanceof Response) return enveloped

        const rows = yield* listManagedTeamMembers(
          caller.session.session.userId,
          c.req.query('teamId')
        )
        if (rows === undefined) return enveloped

        return yield* respondWith(
          c,
          Effect.succeed({
            members: rows.map((row) => ({
              ...row,
              createdAt: row.createdAt?.toISOString() ?? null,
            })),
          }),
          teamMembersResponseSchema
        )
      })
    )
  )
}

/**
 * Handle `POST /add-team-member` — enforce duplicate + capacity rules.
 *
 * Better Auth's `add-team-member` is idempotent (`findOrCreateTeamMember`) and
 * silently succeeds when the user is already on the team, and has no concept
 * of a per-team member cap. Sovrium's group-management contract adds two
 * checks on top of the native endpoint:
 *
 *  1. **Duplicate membership** — a repeat add is an error (HTTP 400) rather
 *     than a silent no-op.
 *  2. **`maxMembers` capacity** — when the team's backing group declares a
 *     `maxMembers` cap, an add that would exceed it is rejected (HTTP 422)
 *     BEFORE forwarding to Better Auth, so the membership is never created.
 *
 * Both run only for an administrator: a caller with no session is answered
 * 401 and anyone else 404 before either is read, as for any other group
 * change, so neither the head count nor the cap reaches them.
 *
 * The capacity gate runs before the Better Auth call (the request must not
 * mutate state when the cap is hit); the duplicate gate runs after (so all
 * Better Auth auth / RBAC / validation runs first, and only an authorized
 * 200 on a pre-existing membership is overridden).
 */
const handleAddTeamMember = async (
  authInstance: AuthInstance,
  c: Context,
  app: App
): Promise<Response> => {
  const body = (await c.req.raw
    .clone()
    .json()
    .catch(() => undefined)) as { teamId?: unknown; userId?: unknown } | undefined
  const teamId = typeof body?.teamId === 'string' ? body.teamId : undefined
  const userId = typeof body?.userId === 'string' ? body.userId : undefined

  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        // Who may change a group first (401 anonymous, 404 anyone but an
        // administrator), so a refused caller learns nothing of the group.
        const caller = yield* requireAdminCaller(authInstance, c, app)
        if (caller instanceof Response) return caller

        const alreadyMember = yield* isExistingTeamMember(teamId, userId)

        // Capacity gate — runs before Better Auth so a rejected add never mutates
        // state. Skipped for duplicate adds (they do not increase the head count).
        const breachedLimit =
          teamId !== undefined && !alreadyMember
            ? yield* breachedTeamCapacity(teamId, app)
            : undefined
        if (breachedLimit !== undefined) {
          return c.json(
            { message: `Team has reached its maximum of ${breachedLimit} members` },
            422
          )
        }

        const response = yield* Effect.tryPromise({
          try: () => Promise.resolve(authInstance.handler(c.req.raw)),
          catch: (cause) => new TeamForwardError({ cause }),
        })
        if (response.status !== 200) return response

        return alreadyMember
          ? c.json({ message: 'User is already a member of this team' }, 400)
          : response
      })
    )
  )
}

/**
 * Register the Sovrium team-API adapters.
 *
 * Returns the Hono app unchanged when auth is not configured (so all
 * `/api/auth/*` requests 404 as before).
 */
export const chainOrganizationTeamRoutes = (
  honoApp: Readonly<Hono>,
  authInstance: AuthInstance,
  app?: App
): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  return honoApp
    .get('/api/auth/organization/list-teams', (c) => envelopeListResponse(authInstance, c, 'teams'))
    .get('/api/auth/organization/list-team-members', (c) =>
      handleListTeamMembers(authInstance, c, app)
    )
    .get('/api/auth/organization/get-team', (c) => handleGetTeam(authInstance, c))
    .post('/api/auth/organization/delete-team', (c) =>
      forwardToBetterAuth(authInstance, c.req.raw, '/api/auth/organization/remove-team')
    )
    .post('/api/auth/organization/add-team-member', (c) =>
      handleAddTeamMember(authInstance, c, app)
    )
}
