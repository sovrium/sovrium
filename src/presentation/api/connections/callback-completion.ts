/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The callback half of a connection's OAuth2 authorization-code flow: the
 * `state` read and judged, then redeemed, then the code exchanged and the
 * token stored. The token is written through `persistConnectionToken` alone,
 * whoever completed the consent.
 *
 * Who presents a state is judged BEFORE it is redeemed: a state a signed-in
 * person opened, presented with no session (401) or by another person (400),
 * stays usable by the person who opened it until it expires. An admin's
 * consent to an app-scoped connection is judged again when it returns: an
 * admin who lost the power to edit operations, or the passkey session the app
 * requires, is answered `404` and nothing is stored. Only a state
 * opened from a credential request link completes with no session, in the
 * browser that pressed the link's button (`credential-link-callback.ts`).
 */

import { Data, Effect } from 'effect'
import {
  effectiveScope,
  findConnection,
  type ConnectionDef,
} from '@/application/use-cases/connections/connection-definition'
import { persistConnectionToken } from '@/application/use-cases/connections/connection-tokens'
import { consumeOAuthState, readOAuthState } from '@/application/use-cases/connections/oauth-state'
import { logError } from '@/infrastructure/logging/logger'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { holdsAppScopePower, isAppScopedOAuth2 } from './app-scope-gate'
import { parseCallbackInputs, type CallbackInputs } from './callback-inputs'
import { presentsLinkBinding, type LinkState } from './credential-link-binding'
import { connectionError } from './error-envelopes'
import { exchangeCodeForToken, resolveOAuth2PropsEnv } from './oauth-flow'
import { requireAuthCodeFields, type OAuth2AuthCodeProps, type OAuth2Props } from './oauth2-props'
import type { OAuthStateEntry } from '@/application/ports/services/oauth-state-store'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const isOAuth2 = (conn: ConnectionDef): conn is ConnectionDef & { props: OAuth2Props } =>
  conn.type === 'oauth2'

/** The token endpoint call itself broke: not a refusal the provider answered. */
class TokenExchangeError extends Data.TaggedError('TokenExchangeError')<{
  readonly cause: unknown
}> {}

export interface ResolvedCallbackContext {
  /**
   * Connection with the auth-code-flow props verified — `requireAuthCodeFields`
   * has confirmed `authorizationUrl`, `tokenUrl`, and `redirectUri` are all
   * present non-empty strings.
   */
  readonly conn: ConnectionDef & { props: OAuth2AuthCodeProps }
  readonly codeVerifier: string | undefined
  readonly code: string
  readonly userId: string
}

/** Who presents the callback: a signed-in person, or nobody (and the 401 a person would get). */
export type CallbackCaller = { readonly userId: string } | { readonly unauthenticated: Response }

/**
 * The connection a callback names, with the auth-code-flow props verified, or
 * the response refusing it: an unknown or non-OAuth2 connection, or one
 * missing a field the flow needs.
 */
export const authCodeConnection = (
  c: Context,
  app: App,
  name: string
): { readonly conn: ResolvedCallbackContext['conn'] } | { readonly response: Response } => {
  const conn = findConnection(app, name)
  if (conn === undefined || !isOAuth2(conn))
    return { response: notFound(c, 'Connection not found') }
  // Resolve `$env.VAR` placeholders before the /token exchange so the
  // clientId/clientSecret/tokenUrl/redirectUri sent to the provider are the
  // real values, not literal `$env.…` strings.
  const resolvedProps = resolveOAuth2PropsEnv(conn.props, app, requestEnv(c))
  // REC-3: schema marks the auth-code fields optional (clientCredentials
  // grant only needs tokenUrl). Validate them at the callback boundary so
  // exchangeCodeForToken can rely on them being defined.
  const fieldsCheck = requireAuthCodeFields(c, resolvedProps, `/api/connections/${name}/callback`)
  if ('response' in fieldsCheck) return { response: fieldsCheck.response }
  // The structural shape is correct (OAuth2AuthCodeProps strictly extends
  // the runtime fields we read), but the explicit `Record<string, unknown>`
  // index on ConnectionDef doesn't combine with a typed interface; assert
  // through ConnectionDef to satisfy the typechecker without widening.
  return {
    conn: { ...conn, props: fieldsCheck.props } as ConnectionDef & { props: OAuth2AuthCodeProps },
  }
}

/** The state the callback names, read without redeeming it, or the 500 its store failure answers. */
const readState = (
  c: Context,
  state: string
): Effect.Effect<
  { readonly entry: OAuthStateEntry | undefined } | { readonly failed: Response },
  never,
  Effect.Services<ReturnType<typeof readOAuthState>>
> =>
  Effect.gen(function* () {
    if (state === '') return { entry: undefined }
    const read = yield* readOAuthState(state).pipe(Effect.result)
    if (read._tag === 'Failure') {
      logError('[connections] state read failed', read.failure)
      return { failed: connectionError(c, 500, 'state_consume_failed') }
    }
    return { entry: read.success }
  })

/**
 * Who presents a person's state, judged before anything is redeemed: the
 * callback's inputs, or the response refusing it (no session 401, another
 * person 400, an unknown state 400).
 */
const judgePresenter = (
  c: Context,
  entry: OAuthStateEntry | undefined,
  caller: CallbackCaller
): { readonly inputs: CallbackInputs } | { readonly response: Response } => {
  const unauthenticated = 'unauthenticated' in caller ? caller.unauthenticated : undefined
  const inputs = parseCallbackInputs(c)
  if ('error' in inputs) {
    return { response: unauthenticated ?? connectionError(c, inputs.status, inputs.error) }
  }
  if (entry === undefined || entry.connectionName !== inputs.name) {
    return { response: unauthenticated ?? connectionError(c, 400, 'invalid_state_or_mismatch') }
  }
  if ('unauthenticated' in caller) return { response: caller.unauthenticated }
  // Bind state to the original session user (defense-in-depth against
  // CSRF / session-fixation: a leaked state value cannot be redeemed by a
  // different signed-in user). If session changed mid-flow, force restart.
  if (entry.userId !== caller.userId) {
    return { response: connectionError(c, 400, 'state_user_mismatch') }
  }
  return { inputs }
}

/**
 * Judge who presents a person's state, then redeem it: the context to
 * complete, or the response refusing the callback. A refusal redeems nothing.
 */
const judgeThenRedeem = (
  c: Context,
  app: App,
  input: {
    readonly entry: OAuthStateEntry | undefined
    readonly caller: CallbackCaller
  }
) =>
  Effect.gen(function* (): Effect.fn.Return<
    ResolvedCallbackContext | { readonly response: Response },
    never,
    | Effect.Services<ReturnType<typeof consumeOAuthState>>
    | Effect.Services<ReturnType<typeof holdsAppScopePower>>
  > {
    const judged = judgePresenter(c, input.entry, input.caller)
    if ('response' in judged) return judged
    const { inputs } = judged
    const conn = authCodeConnection(c, app, inputs.name)
    if ('response' in conn) return conn
    // The admin's consent to the shared credential returns: she must still
    // hold the power to change it, with the session the app requires.
    if (
      'userId' in input.caller &&
      isAppScopedOAuth2(conn.conn) &&
      !(yield* holdsAppScopePower(c, input.caller.userId, app, 'edit').pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[connections] callback power not read', cause))
        ),
        // effect-swallow: logged above; a power that cannot be read admits nobody.
        Effect.orElseSucceed(() => false)
      ))
    ) {
      return { response: notFound(c, 'Connection not found') }
    }

    const redeemed = yield* consumeOAuthState(inputs.state).pipe(Effect.result)
    if (redeemed._tag === 'Failure') {
      logError('[connections] state consume failed', redeemed.failure)
      return { response: connectionError(c, 500, 'state_consume_failed') }
    }
    if (redeemed.success === undefined) {
      return { response: connectionError(c, 400, 'invalid_state_or_mismatch') }
    }
    return {
      conn: conn.conn,
      codeVerifier: redeemed.success.codeVerifier,
      code: inputs.code,
      userId: redeemed.success.userId,
    }
  })

/**
 * What a callback is: a person's consent to complete (its context), a
 * credential request link's consent (`link`, `undefined` when the browser
 * holds a link's cookie but the state is gone), or the response refusing it.
 */
export const resolveCallbackContext = (c: Context, app: App, caller: CallbackCaller) =>
  Effect.gen(function* (): Effect.fn.Return<
    | ResolvedCallbackContext
    | { readonly response: Response }
    | { readonly link: LinkState | undefined },
    never,
    | Effect.Services<ReturnType<typeof consumeOAuthState>>
    | Effect.Services<ReturnType<typeof holdsAppScopePower>>
  > {
    const state = c.req.query('state') ?? ''
    const read = yield* readState(c, state)
    if ('failed' in read) return { response: read.failed }
    const { entry } = read
    const name = c.req.param('name')
    if (entry?.credentialRequestId !== undefined && entry.connectionName === name) {
      return { link: { state, entry } }
    }
    if (entry === undefined && presentsLinkBinding(c)) return { link: undefined }
    return yield* judgeThenRedeem(c, app, { entry, caller })
  })

/**
 * Exchange the callback's code for a token and store it, as the connection's
 * scope says: the token, or the response that refuses the callback.
 */
export const completeAuthorization = Effect.fn('connections.complete-authorization')(function* (
  c: Context,
  ctx: ResolvedCallbackContext
): Effect.fn.Return<
  { readonly connectionId: string } | { readonly response: Response },
  TokenExchangeError,
  Effect.Services<ReturnType<typeof persistConnectionToken>>
> {
  const exchange = yield* Effect.tryPromise({
    try: () => exchangeCodeForToken(ctx.conn.props, ctx.code, ctx.codeVerifier),
    catch: (cause) => new TokenExchangeError({ cause }),
  })
  // A failure the exchange could not name carries no detail (see exchangeCodeForToken).
  if (!exchange.ok) {
    return {
      response: connectionError(c, 502, 'token_exchange_failed', { detail: exchange.error }),
    }
  }
  const accessToken = exchange.tokens.access_token
  if (accessToken === undefined || accessToken === '') {
    return { response: connectionError(c, 502, 'token_response_missing_access_token') }
  }

  const result = yield* persistConnectionToken({
    conn: ctx.conn,
    scope: effectiveScope(ctx.conn.props),
    userId: ctx.userId,
    credential: {
      accessToken,
      refreshToken: exchange.tokens.refresh_token,
      expiresAt:
        typeof exchange.tokens.expires_in === 'number'
          ? new Date(Date.now() + exchange.tokens.expires_in * 1000)
          : undefined,
      tokenFields: exchange.fields,
    },
  }).pipe(Effect.result)
  if (result._tag === 'Failure') {
    logError('[connections] token persistence failed', result.failure)
    return { response: connectionError(c, 500, 'token_persistence_failed') }
  }
  return { connectionId: result.success }
})
