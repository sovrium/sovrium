/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The callback of a consent started from a credential request link's button.
 *
 * **The browser binding** (`credential-link-binding.ts`). Pressing the link's
 * button leaves a cookie in that browser holding a random value; the OAuth
 * state keeps only its SHA256. A callback presenting the link's state
 * without the matching cookie shows the could-not-complete page and leaves
 * the state usable in the browser that holds it: the provider address the
 * button led to cannot be handed to someone else, whose account would then
 * back the connection.
 *
 * **The claim.** In the right browser, the state is redeemed, the link is
 * judged again (unused, unexpired, its asker still allowed), the code is
 * exchanged, and only then is the link claimed by compare-and-set
 * (`completeCredentialRequest`): of two consents completing from one link,
 * the one that loses has its token discarded. A consent refused at the
 * provider, or one that fails, leaves the link usable until it expires.
 *
 * Every answer here is one of the link's pages (`credential-link-pages.ts`).
 */

import { Data, Effect } from 'effect'
import { findConnection } from '@/application/use-cases/connections/connection-definition'
import {
  completeCredentialRequest,
  usableCredentialRequestById,
  type UsableCredentialRequest,
} from '@/application/use-cases/connections/credential-requests'
import { consumeOAuthState } from '@/application/use-cases/connections/oauth-state'
import { idTokenAccount } from '@/domain/models/app/connections/credential-link-service'
import { logError } from '@/infrastructure/logging/logger'
import { isAppScopedOAuth2 } from './app-scope-gate'
import { authCodeConnection, type ResolvedCallbackContext } from './callback-completion'
import { holdsBinding, unbind, type LinkState } from './credential-link-binding'
import { credentialLinkPage } from './credential-link-pages'
import { exchangeCodeForToken } from './oauth-flow'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The token endpoint call itself broke: not a refusal the provider answered. */
class LinkTokenExchangeError extends Data.TaggedError('LinkTokenExchangeError')<{
  readonly cause: unknown
}> {}

/** The refused-or-cancelled marker a provider sends back instead of a code. */
const providerRefused = (c: Context): boolean => (c.req.query('error') ?? '') !== ''

/** Redeem the state now that the browser is the right one, and judge the link again. */
const redeemAndJudge = (c: Context, app: App, link: LinkState) =>
  Effect.gen(function* () {
    const redeemed = yield* consumeOAuthState(link.state)
    if (redeemed === undefined)
      return { ok: false as const, page: credentialLinkPage(c, 'could-not-complete', 400) }
    const request = yield* usableCredentialRequestById({
      id: link.entry.credentialRequestId ?? '',
      now: new Date(),
      app,
    })
    if (request === undefined)
      return { ok: false as const, page: credentialLinkPage(c, 'no-longer-works', 404) }
    const resolved = authCodeConnection(c, app, link.entry.connectionName)
    if ('response' in resolved)
      return { ok: false as const, page: credentialLinkPage(c, 'unavailable', 503) }
    return {
      ok: true as const,
      request,
      conn: resolved.conn,
      codeVerifier: redeemed.codeVerifier,
    }
  })

/** What completing a link's consent reads and writes. */
type LinkCallbackServices =
  | Effect.Services<ReturnType<typeof consumeOAuthState>>
  | Effect.Services<ReturnType<typeof usableCredentialRequestById>>
  | Effect.Services<ReturnType<typeof completeCredentialRequest>>

/** Exchange the code and complete the request: the completed page, or why not. */
const exchangeAndComplete = (
  c: Context,
  judged: {
    readonly request: UsableCredentialRequest
    readonly conn: ResolvedCallbackContext['conn']
    readonly codeVerifier: string | undefined
  },
  code: string
) =>
  Effect.gen(function* () {
    const exchange = yield* Effect.tryPromise({
      try: () => exchangeCodeForToken(judged.conn.props, code, judged.codeVerifier),
      catch: (cause) => new LinkTokenExchangeError({ cause }),
    })
    const accessToken = exchange.ok ? exchange.tokens.access_token : undefined
    if (!exchange.ok || accessToken === undefined || accessToken === '') {
      return credentialLinkPage(c, 'could-not-complete', 502)
    }
    const { tokens } = exchange
    const outcome = yield* completeCredentialRequest({
      conn: judged.conn,
      request: judged.request,
      credential: {
        accessToken,
        refreshToken: tokens.refresh_token,
        expiresAt:
          typeof tokens.expires_in === 'number'
            ? new Date(Date.now() + tokens.expires_in * 1000)
            : undefined,
        tokenFields: exchange.fields,
      },
      account: idTokenAccount((tokens as Readonly<Record<string, unknown>>)['id_token']),
      now: new Date(),
    })
    // A claim that lost: another consent from the link completed first, or it expired.
    return outcome === 'completed'
      ? credentialLinkPage(c, 'completed', 200)
      : credentialLinkPage(c, 'no-longer-works', 404)
  })

/** End a consent the provider refused, or that came back without a code: the state is spent. */
const endWithoutCode = (c: Context, link: LinkState) =>
  Effect.gen(function* () {
    yield* consumeOAuthState(link.state)
    unbind(c, link.entry.connectionName)
    return providerRefused(c)
      ? credentialLinkPage(c, 'cancelled', 200)
      : credentialLinkPage(c, 'could-not-complete', 400)
  })

/** Complete a link's consent at its callback; see the module header. */
export const completeCredentialLinkCallback = (c: Context, app: App, link: LinkState | undefined) =>
  Effect.gen(function* (): Effect.fn.Return<Response, unknown, LinkCallbackServices> {
    if (link === undefined) return credentialLinkPage(c, 'could-not-complete', 400)
    const name = link.entry.connectionName
    if (!isAppScopedOAuth2(findConnection(app, name)) || !holdsBinding(c, link.entry)) {
      return credentialLinkPage(c, 'could-not-complete', 400)
    }
    const code = c.req.query('code') ?? ''
    if (providerRefused(c) || code === '') return yield* endWithoutCode(c, link)
    const judged = yield* redeemAndJudge(c, app, link)
    unbind(c, name)
    if (!judged.ok) return judged.page
    return yield* exchangeAndComplete(c, judged, code)
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logError('[connections] credential request consent failed', cause)
        return credentialLinkPage(c, 'could-not-complete', 500)
      })
    ),
    Effect.withSpan('connections.complete-credential-link')
  )
