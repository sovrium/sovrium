/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth profile endpoint (`/api/auth/oauth2/userinfo`) under the app's
 * access rules.
 *
 * The endpoint takes an OAuth access token, which the account gate cannot
 * judge (`getSession` does not resolve one). So the profile is asked of Better
 * Auth first, and the account its `sub` names is then judged by the same
 * rules `/mcp` applies to a token (`runtime/oauth-caller-standing.ts`): a
 * banned account, an account outside the allowed email domains, or a request
 * from an address the account's network rules do not allow on the `api`
 * surface, is answered as the same request carrying no token; an account that
 * must still enrol a second factor is answered the canonical 404. The profile
 * Better Auth produced is discarded either way. So is the profile of a token
 * whose connection has ended (a disconnect, a ban, a password reset).
 *
 * A ban can apply to any app with sign-in, so the check runs wherever the auth
 * routes are mounted, ahead of Better Auth's catch-all: one account read per
 * served profile.
 */

import { Effect } from 'effect'
import { findTokenSubject } from '@/application/use-cases/auth/oauth-caller-standing'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { presentedTokenStands } from '@/presentation/api/auth/oauth-token-standing'
import {
  refusedOAuthCallerAnswer,
  withoutCredential,
  type OAuthRefusalAnswers,
  type OAuthSubjectRow,
} from '@/presentation/api/runtime/oauth-caller-standing'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Context, Hono } from 'hono'

const USERINFO_PATH = '/api/auth/oauth2/userinfo'

/** The subject a profile answer names, when it is a served profile. */
const profileSubject = async (response: Response): Promise<string | undefined> => {
  if (response.status !== 200) return undefined
  const body = (await response
    .clone()
    .json()
    .catch(() => undefined)) as { readonly sub?: unknown } | undefined
  return typeof body?.sub === 'string' && body.sub !== '' ? body.sub : undefined
}

/**
 * The stored account `subject` names, or `undefined` when there is none or it
 * cannot be read (then the token is answered as no token: fail closed).
 */
const subjectRow = (c: Context, subject: string): Promise<OAuthSubjectRow | undefined> =>
  runDomainPromise(
    c,
    findTokenSubject(subject).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[oauth-userinfo] subject lookup failed', cause))
      ),
      // effect-swallow: an unreadable subject is answered as a request carrying no token, which is the closed answer; the cause is logged above.
      Effect.orElseSucceed((): OAuthSubjectRow | undefined => undefined)
    )
  )

/**
 * The access token the provider reads from the request, read the provider's
 * way: the `Authorization` header (`Bearer` or `DPoP`), else the LAST posted
 * `access_token`, as the provider keeps the last of a repeated form field.
 * Reading the first instead would let `access_token=x&access_token=<token>`
 * have one token judged and another served. `undefined` when nothing is read
 * the provider's way, which a served profile then refuses.
 */
export const presentedUserinfoToken = async (request: Request): Promise<string | undefined> => {
  const authorization = (request.headers.get('authorization') ?? '').trim()
  const header = /^(Bearer|DPoP)\s+(.+)$/i.exec(authorization)
  if (header !== null) return header[2]!.trim()
  if (authorization !== '' || request.method !== 'POST') return undefined
  const form = await request.formData().catch(() => undefined)
  const posted = form?.getAll('access_token').at(-1)
  return typeof posted === 'string' && posted !== '' ? posted : undefined
}

/**
 * Whether the connection a served profile's token was issued on still stands
 * (`oauth-token-standing.ts`), as `/mcp` judges it. An opaque token
 * is judged by its stored row against the person's consents. A profile served
 * for a token this cannot read is refused: the provider never serves one
 * without a token, so an unread token is one read differently, never none.
 */
const connectionStands = async (c: Context): Promise<boolean> => {
  const token = await presentedUserinfoToken(c.req.raw.clone())
  return token !== undefined && presentedTokenStands(c, token)
}

/** Serve the profile endpoint, holding the account its token names to the app's access rules. */
export const setupOauthUserinfoStanding = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app?: App,
  refusedHere?: OAuthRefusalAnswers['refusedHere']
): Readonly<Hono> => {
  // `setupAuthRoutes` mounts this only for an app with an `auth` block.
  if (app === undefined) return honoApp
  const answerWithoutToken = (c: Context) => () =>
    authInstance.handler(withoutCredential(c.req.raw))
  return honoApp.on(['GET', 'POST'], USERINFO_PATH, async (c) => {
    const answered = await authInstance.handler(c.req.raw.clone())
    const subject = await profileSubject(answered)
    if (subject === undefined) return answered
    const row = await subjectRow(c, subject)
    if (row === undefined || !(await connectionStands(c))) return answerWithoutToken(c)()
    const answers = { answerWithoutToken: answerWithoutToken(c), refusedHere }
    return (await refusedOAuthCallerAnswer(c, app, { ...row, id: subject }, answers)) ?? answered
  })
}
