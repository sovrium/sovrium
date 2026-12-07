/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared OAuth2 authorization-code helpers reused by BOTH the
 * schema-author-facing runtime routes (`/api/connections/:name/*` in
 * `./index.ts`) AND the admin-tier action routes
 * (`/api/admin/connections/:id|:name/*` in
 * `presentation/api/routes/admin/connections-actions.ts`).
 *
 * These are the pure / single-purpose pieces of the OAuth2 state machine —
 * the authorize-URL builder, the token-exchange body builder, the token
 * exchange itself (SSRF-guarded), and the PKCE-active predicate. Extracting
 * them here keeps the two route surfaces from drifting (DRY) while leaving the
 * route-specific orchestration (session gating, state save/consume, persistence
 * scoping) in each handler file.
 */

import {
  buildEnvLookup,
  resolveEnvInValue,
} from '@/application/use-cases/automations/resolve-env-vars'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { computeCodeChallenge } from '@/domain/kernel/identity/pkce'
import { OAUTH_CALLBACK_TIMEOUT_MS } from '@/domain/kernel/time/timeouts'
import { exchangeMetaLongLivedToken } from '@/infrastructure/connections/long-lived-token-exchange'
import {
  guardedFetch,
  guardedText,
  TOKEN_RESPONSE_MAX_BYTES,
  type GuardedResponse,
} from '@/infrastructure/egress/guarded-fetch'
import { logError } from '@/infrastructure/logging/logger'
// prettier-ignore
import { RESERVED_AUTH_PARAMS, RESERVED_TOKEN_PARAMS, applyExtraParamsExcludingReserved } from './oauth2-reserved-params'
import type { OAuth2AuthCodeProps, OAuth2Props } from './oauth2-props'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { EnvVars } from '@/domain/models/app/env'

/**
 * Resolve `$env.VAR` references in every string leaf of an oauth2 props object
 * against `app.env` (schema `default` fallback) + `env`. The connection
 * prop schema documents clientId / clientSecret / redirectUri / tokenUrl /
 * authorizationUrl / audience as "supports $env.VAR", so the OAuth flow MUST
 * resolve them before they reach the provider — otherwise a shipped app that
 * declares its credentials as `$env.GOOGLE_OAUTH_CLIENT_ID` would hand the
 * literal placeholder to Google (which rejects it).
 *
 * Reuses the canonical automation resolver (`buildEnvLookup` +
 * `resolveEnvInValue`, the same path `auth-headers.ts` uses). `resolveEnvInValue`
 * walks all string leaves (incl. the `scopes` string array) and passes
 * non-string / unreferenced values through unchanged — so a connection using
 * literal prop values (every pre-existing oauth2 spec) is unaffected.
 *
 * Generic over the props shape so it preserves `OAuth2Props` vs
 * `OAuth2AuthCodeProps` for the caller (the resolution is value-only — the set
 * of keys and their types are unchanged).
 */
export const resolveOAuth2PropsEnv = <P extends OAuth2Props>(
  props: P,
  app: App,
  env: ProcessEnvShape
): P => {
  const envLookup = buildEnvLookup((app as { env?: EnvVars }).env, env)
  return resolveEnvInValue(props, envLookup) as P
}

/**
 * The PKCE method an authorization uses: the connection's own, `S256` when it
 * names none, and `undefined` — no challenge, no verifier — only for the
 * explicit `pkce: 'none'` a provider that refuses a code challenge needs.
 * The one place the default is decided: the verifier, the authorize URL and
 * the code exchange all follow it.
 */
export const resolvePkceMethod = (pkce: OAuth2Props['pkce']): 'S256' | 'plain' | undefined => {
  if (pkce === 'none') return undefined
  return pkce ?? 'S256'
}

/** Whether an authorization sends a code challenge (see {@link resolvePkceMethod}). */
export const isPkceActive = (pkce: OAuth2Props['pkce']): boolean =>
  resolvePkceMethod(pkce) !== undefined

/**
 * Build the provider authorization URL with the full OAuth2 + PKCE param set.
 * Pure — no I/O. The `code_challenge` is derived from the verifier only when
 * PKCE is active; the verifier itself stays server-side.
 */
export const buildAuthorizeUrl = (
  props: OAuth2AuthCodeProps,
  state: string,
  codeVerifier: string | undefined
): string => {
  const url = new URL(props.authorizationUrl)
  url.searchParams.set('client_id', props.clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', props.redirectUri)
  // Scopes are optional in the schema. Default to empty string so the
  // OAuth provider receives a `scope=` param even when the user didn't
  // request any (some providers reject the request otherwise; others
  // ignore the empty value).
  url.searchParams.set('scope', (props.scopes ?? []).join(' '))
  url.searchParams.set('state', state)
  const pkceMethod = resolvePkceMethod(props.pkce)
  if (codeVerifier !== undefined && pkceMethod !== undefined) {
    url.searchParams.set('code_challenge', computeCodeChallenge(codeVerifier, pkceMethod))
    url.searchParams.set('code_challenge_method', pkceMethod)
  }
  // Audience: e.g. Auth0 requires this on the authorization endpoint
  // (and also on the token endpoint — see exchangeCodeForToken below).
  if (props.audience !== undefined && props.audience !== '') {
    url.searchParams.set('audience', props.audience)
  }
  // extraAuthParams: arbitrary provider-specific params (e.g. Google's
  // access_type=offline, prompt=consent for refresh-token issuance).
  // Reserved standard params are filtered out — see oauth2-reserved-params.ts.
  applyExtraParamsExcludingReserved(url.searchParams, props.extraAuthParams, RESERVED_AUTH_PARAMS)
  return url.toString()
}

export interface OAuthTokenResponse {
  readonly access_token?: string
  readonly refresh_token?: string
  readonly expires_in?: number
  readonly token_type?: string
}

/**
 * The token-response fields the connection keeps (`tokenFields`), as strings —
 * only the ones the provider actually returned. `undefined` when none.
 */
const keptTokenFields = (
  tokens: OAuthTokenResponse,
  keep: readonly string[] | undefined
): Readonly<Record<string, string>> | undefined => {
  const raw = tokens as Readonly<Record<string, unknown>>
  const entries = (keep ?? [])
    .map((name) => [name, raw[name]] as const)
    .filter(
      (entry): entry is readonly [string, string | number] =>
        typeof entry[1] === 'string' || typeof entry[1] === 'number'
    )
    .map(([name, value]) => [name, String(value)] as const)
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/**
 * Build the form-encoded body sent to the token endpoint. Extracted so it can
 * be tested in isolation and shared between the runtime + admin callbacks.
 */
export const buildTokenExchangeBody = (
  props: OAuth2AuthCodeProps,
  code: string,
  codeVerifier: string | undefined
): URLSearchParams => {
  const body = new URLSearchParams()
  body.set('grant_type', 'authorization_code')
  body.set('code', code)
  body.set('redirect_uri', props.redirectUri)
  body.set('client_id', props.clientId)
  body.set('client_secret', props.clientSecret)
  if (codeVerifier !== undefined) {
    body.set('code_verifier', codeVerifier)
  }
  // Audience: identical semantics to the authorization endpoint —
  // some providers (Auth0, Okta) require it on /token as well so the
  // returned access-token is bound to the right resource server.
  if (props.audience !== undefined && props.audience !== '') {
    body.set('audience', props.audience)
  }
  // extraTokenParams: provider-specific knobs (e.g. Google's
  // include_granted_scopes=true). Reserved standard params filtered out —
  // see oauth2-reserved-params.ts (mirror of extraAuthParams handling).
  applyExtraParamsExcludingReserved(body, props.extraTokenParams, RESERVED_TOKEN_PARAMS)
  return body
}

/**
 * With `longLivedToken: { style: meta }`, the short-lived token of the code
 * exchange is exchanged for a long-lived one before anything is stored. A
 * refused exchange refuses the whole callback: an hour-long token stored as
 * if it were the connection would silently die within the day.
 */
const toLongLivedToken = async (
  props: OAuth2AuthCodeProps,
  tokens: OAuthTokenResponse
): Promise<
  | { readonly ok: true; readonly tokens: OAuthTokenResponse }
  | { readonly ok: false; readonly error: string }
> => {
  const shortLived = tokens.access_token
  if (props.longLivedToken?.style !== 'meta' || shortLived === undefined || shortLived === '') {
    return { ok: true, tokens }
  }
  const result = await exchangeMetaLongLivedToken(props, shortLived)
  if (!result.ok) return { ok: false, error: `long_lived_${result.error}` }
  return {
    ok: true,
    tokens: {
      ...tokens,
      access_token: result.accessToken,
      expires_in:
        result.expiresAt === undefined
          ? undefined
          : Math.round((result.expiresAt.getTime() - Date.now()) / 1000),
    },
  }
}

/**
 * The code exchange's request bounds. Its form carries the authorization code and
 * the client secret, so a redirect to another origin is refused, never followed.
 */
const CODE_EXCHANGE_OPTIONS = {
  timeoutMs: OAUTH_CALLBACK_TIMEOUT_MS,
  maxBodyBytes: TOKEN_RESPONSE_MAX_BYTES,
  bodyCarriesSecret: true,
} as const

/**
 * The token endpoint's answer as tokens. Cut at the size cap, the answer is not
 * JSON: say so rather than surface the parser's message about a truncated
 * document. An answer that is not JSON comes back nameless, like any other
 * failure the exchange does not name, and goes to the server log only.
 */
const tokensOf = (
  response: GuardedResponse
):
  | { readonly ok: true; readonly tokens: OAuthTokenResponse }
  | { readonly ok: false; readonly error: string | undefined } => {
  if (response.truncated) return { ok: false, error: 'token_response_too_large' }
  const parsed = parseJsonText(guardedText(response))
  if (parsed !== undefined) return { ok: true, tokens: parsed as OAuthTokenResponse }
  logError(
    '[connections] token exchange failed',
    new Error('the token endpoint answered something that is not JSON')
  )
  return { ok: false, error: undefined }
}

/**
 * Exchange an authorization code (+ PKCE verifier) for tokens at the provider
 * `tokenUrl`. SSRF-guarded on the URL and every redirect hop (`guardedFetch`)
 * so a misconfigured `tokenUrl` cannot exchange the auth code against an
 * internal host.
 *
 * A failure the exchange names (`token_endpoint_401`, `token_response_too_large`,
 * `token_invalid_url_*`, `long_lived_*`) comes back as that name. Any other
 * failure (an unreachable endpoint, an answer that is not JSON) comes back with
 * no name at all: its own text can name an internal host and port, so it goes
 * to the server log only.
 */
export const exchangeCodeForToken = async (
  props: OAuth2AuthCodeProps,
  code: string,
  codeVerifier: string | undefined
): Promise<
  | {
      readonly ok: true
      readonly tokens: OAuthTokenResponse
      readonly fields: Readonly<Record<string, string>> | undefined
    }
  | { readonly ok: false; readonly error: string | undefined }
> => {
  const body = buildTokenExchangeBody(props, code, codeVerifier)

  try {
    const sent = await guardedFetch(
      props.tokenUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
      },
      CODE_EXCHANGE_OPTIONS
    )
    if (!sent.ok) return { ok: false, error: `token_invalid_url_${sent.reason}` }
    const { response } = sent
    if (!response.ok) {
      return { ok: false, error: `token_endpoint_${String(response.status)}` }
    }
    const read = tokensOf(response)
    if (!read.ok) return read
    const { tokens } = read
    const exchanged = await toLongLivedToken(props, tokens)
    if (!exchanged.ok) return exchanged
    return {
      ok: true,
      tokens: exchanged.tokens,
      fields: keptTokenFields(tokens, props.tokenFields),
    }
  } catch (error) {
    // Swallowed into a nameless failure on purpose: the caller answers 502
    // without the error's text, which stays here, in the log, cause included.
    logError('[connections] token exchange failed', error)
    return { ok: false, error: undefined }
  }
}
