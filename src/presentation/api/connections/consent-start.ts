/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { Effect } from 'effect'
import { saveOAuthState } from '@/application/use-cases/connections/oauth-state'
import { generateCodeVerifier, generateOAuthState } from '@/domain/kernel/identity/pkce'
import { logError } from '@/infrastructure/logging/logger'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { connectionError } from './error-envelopes'
import { buildAuthorizeUrl, isPkceActive, resolveOAuth2PropsEnv } from './oauth-flow'
import { requireAuthCodeFields, type OAuth2Props } from './oauth2-props'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** What starting a consent needs: the connection, and who or what the state is bound to. */
interface ConsentInput {
  readonly name: string
  readonly props: OAuth2Props
  readonly userId: string
  readonly credentialRequestId?: string
  /** The hash of the browser-binding cookie's value set beside a link's consent. */
  readonly browserBindingHash?: string
}

/**
 * Open a consent for connection `name`: a fresh `state` (and PKCE verifier)
 * recorded for the callback to redeem, bound to the signed-in person who opened
 * it, or to the credential request whose link's button was pressed and the
 * browser that pressed it. Answers the provider's consent address, or the
 * response refusing to start.
 *
 * REC-3: the schema marks `authorizationUrl`/`tokenUrl`/`redirectUri` optional
 * (a client-credentials grant needs only `tokenUrl`), so they are required
 * here, after `$env.VAR` placeholders are resolved, so the authorize URL
 * carries the real values and never calls `new URL(undefined)`.
 */
export const openConsent = Effect.fn('connections.consent-open')(function* (
  c: Context,
  app: App,
  input: ConsentInput
): Effect.fn.Return<
  { readonly address: string } | { readonly response: Response },
  never,
  Effect.Services<ReturnType<typeof saveOAuthState>>
> {
  const fieldsCheck = requireAuthCodeFields(
    c,
    resolveOAuth2PropsEnv(input.props, app, requestEnv(c)),
    `/api/connections/${input.name}/callback`
  )
  if ('response' in fieldsCheck) return { response: fieldsCheck.response }
  const { props } = fieldsCheck

  const state = generateOAuthState(randomBytes)
  const codeVerifier = isPkceActive(props.pkce) ? generateCodeVerifier(randomBytes) : undefined

  const saveResult = yield* saveOAuthState({
    state,
    connectionName: input.name,
    userId: input.userId,
    codeVerifier,
    redirectUri: props.redirectUri,
    ...(input.credentialRequestId === undefined
      ? {}
      : { credentialRequestId: input.credentialRequestId }),
    ...(input.browserBindingHash === undefined
      ? {}
      : { browserBindingHash: input.browserBindingHash }),
  }).pipe(Effect.result)
  if (saveResult._tag === 'Failure') {
    logError('[connections] state save failed', saveResult.failure)
    return { response: connectionError(c, 500, 'state_save_failed') }
  }

  return { address: buildAuthorizeUrl(props, state, codeVerifier) }
})

/** Send the signed-in caller to the provider's consent for connection `name` (`302`). */
export const startConsent = Effect.fn('connections.consent-redirect')(function* (
  c: Context,
  app: App,
  input: ConsentInput
) {
  const opened = yield* openConsent(c, app, input)
  return 'response' in opened ? opened.response : c.redirect(opened.address, 302)
})
