/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { createAuthMiddleware } from 'better-auth/api'
import {
  authorizeResumePathOf,
  takeMailedRequest,
} from '@/domain/models/app/auth/authorize-resume-service'
import { owesSecondStep } from './two-factor-passwordless'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * A sign-in that comes back by mail continues the application's request it
 * was asked from.
 *
 * A sign-in page opened by an OAuth authorize request asks for a sign-in link,
 * or a sign-up whose address must be confirmed, with a way back carrying the
 * page's signed request (`withMailedRequest`). Following the link opens a
 * session and answers with a redirect to that way back. This hook takes the
 * request out of it, always, and checks it again with the server's secret:
 * signature and lifetime. Only when both hold, and the link did open a session,
 * is the reader sent to the authorize endpoint instead, which checks the client,
 * its return address and the code challenge once more. An altered or expired
 * request is dropped: the reader lands on the way back alone, and no client is
 * handed a code.
 *
 * A link that stops at the second step is left to `redirectToSecondStep`
 * (`two-factor-passwordless.ts`), which spreads the request into the sign-in
 * page's address so the code form there sends it back, checked by Better Auth.
 */

/** The links whose answer is a redirect to the way back they carry. */
const MAILED_LINK_PATHS: ReadonlySet<string> = new Set(['/magic-link/verify', '/verify-email'])

/** The response headers an `after` hook may still change. */
const responseHeadersOf = (ctx: AuthMiddlewareCtx): Headers | undefined =>
  (ctx.context as { readonly responseHeaders?: Headers }).responseHeaders

/** Whether this request opened a session the reader keeps (no second step owed). */
const openedSession = (ctx: AuthMiddlewareCtx): boolean =>
  (ctx.context as { readonly newSession?: unknown }).newSession != null &&
  !owesSecondStep(ctx.context.returned)

/** What a followed link's hook reads to decide where it sends the reader. */
export interface MailedLinkAnswer {
  /** The redirect the link answered with. */
  readonly location: string
  /** This server's own address, which a relative `location` is read against. */
  readonly baseURL: string
  /** Whether the link opened a session the reader keeps. */
  readonly opened: boolean
  /** Better Auth's check of a signed request: signature and lifetime, with the server's secret. */
  readonly verify: (request: string) => Promise<boolean>
  readonly nowMs: number
}

/**
 * Where a followed link sends the reader: the authorize endpoint when its way
 * back carried a request this server signed, still alive, and the link opened
 * a session; else the way back without it. `undefined` when it carried none.
 */
export async function mailedLinkTarget(answer: MailedLinkAnswer): Promise<string | undefined> {
  const { request, path } = takeMailedRequest(answer.location, answer.baseURL)
  if (request === undefined) return undefined
  const verified = answer.opened && (await answer.verify(request))
  return (verified ? authorizeResumePathOf(request, answer.nowMs) : undefined) ?? path
}

/** Sends the followed link on, its carried request taken out and checked. */
const continueMailedRequest = createAuthMiddleware(async (ctx: AuthMiddlewareCtx) => {
  const location = responseHeadersOf(ctx)?.get('location')
  if (location === null || location === undefined) return
  const target = await mailedLinkTarget({
    location,
    baseURL: ctx.context.baseURL,
    opened: openedSession(ctx),
    verify: (request) => verifyOAuthQueryParams(request, ctx.context.secret),
    nowMs: Date.now(),
  })
  if (target !== undefined) ctx.setHeader('location', target)
})

/**
 * The plugin continuing a mailed sign-in's authorize request, on an app with
 * sign-in (none otherwise). Register it after the two-factor plugins, so a
 * link that owes its second step has been sent to the sign-in page before this
 * hook reads where it goes.
 */
export const buildMailedAuthorizeRequestPlugin = (authConfig: Auth | undefined) =>
  authConfig === undefined ? [] : [mailedAuthorizeRequestPlugin()]

const mailedAuthorizeRequestPlugin = () =>
  ({
    id: 'sovrium-mailed-authorize-request',
    hooks: {
      after: [
        {
          matcher: (ctx: { readonly path?: string }) => MAILED_LINK_PATHS.has(ctx.path ?? ''),
          handler: continueMailedRequest,
        },
      ],
    },
  }) satisfies BetterAuthPlugin
