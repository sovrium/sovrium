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
 * Auth first, and the account its `sub` names is then judged by the same two
 * rules `/mcp` applies to a token (`runtime/oauth-caller-standing.ts`): from
 * an address the account's network rules do not allow on the `api` surface,
 * the request is answered as the same request carrying no token; an account
 * that must still enrol a second factor is answered the canonical 404. The
 * profile Better Auth produced is discarded either way.
 *
 * Mounted only when the app declares one of those rules, ahead of Better
 * Auth's catch-all.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { restrictsEmailDomains } from '@/domain/models/app/auth/allowed-email-domains-service'
import { networkRulesOf } from '@/domain/models/app/auth/network-access-service'
import { twoFactorRequirementOf } from '@/domain/models/app/auth/two-factor-requirement-service'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import {
  refusedOAuthCallerAnswer,
  withoutCredential,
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
    Effect.gen(function* () {
      const authRepository = yield* AuthRepository
      return yield* authRepository.findUserRole(subject)
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[oauth-userinfo] subject lookup failed', cause))
      ),
      // effect-swallow: an unreadable subject is answered as a request carrying no token, which is the closed answer; the cause is logged above.
      Effect.orElseSucceed((): OAuthSubjectRow | undefined => undefined)
    )
  )

/** Serve the profile endpoint, holding the account its token names to the app's access rules. */
export const setupOauthUserinfoStanding = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app?: App
): Readonly<Hono> => {
  const declaresRules =
    networkRulesOf(app?.auth).length > 0 ||
    twoFactorRequirementOf(app?.auth) !== undefined ||
    restrictsEmailDomains(app?.auth)
  if (app === undefined || !declaresRules) return honoApp
  const answerWithoutToken = (c: Context) => () =>
    authInstance.handler(withoutCredential(c.req.raw))
  return honoApp.on(['GET', 'POST'], USERINFO_PATH, async (c) => {
    const answered = await authInstance.handler(c.req.raw.clone())
    const subject = await profileSubject(answered)
    if (subject === undefined) return answered
    const row = await subjectRow(c, subject)
    if (row === undefined) return answerWithoutToken(c)()
    return (await refusedOAuthCallerAnswer(c, app, row, answerWithoutToken(c))) ?? answered
  })
}
