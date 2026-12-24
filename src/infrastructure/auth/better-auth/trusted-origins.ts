/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The origins a cookie-bearing request may come from, as both judges of a
 * cross-site request read them: the origin guard in front of every route
 * (`presentation/api/middleware/cross-site-request-guard.ts`) and Better
 * Auth's own origin check behind it.
 *
 * The guard trusts the app's own origin and those `SOVRIUM_CORS_ORIGINS`
 * lists, plus a provider's origin only for a `POST` to that provider's own
 * answer address (Apple's callback, a SAML provider's assertion consumer
 * address). The auth library's list also keeps every SSO provider's origin,
 * because it needs an OIDC issuer to discover it and fetch its keys; the
 * guard runs first and is the stricter of the two. Both lists are derived
 * here from the same inputs, so they cannot drift.
 */

import { isAddressedOrigin } from '@/domain/kernel/url/request-base-url'
import { getStrategy } from '@/domain/models/app/auth'
import { resolveTrustedProxyHops } from '@/domain/models/process-env/proxy'
import { preBindOrigin } from '@/domain/models/process-env/server'
import { isTransportRelaxed, resolveCorsOrigins } from '@/infrastructure/process/security-posture'
import { buildSsoContext, samlAnswerOrigins, ssoTrustedOrigins } from './sso-origins'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The base URL Better Auth is configured with: the one pre-bind address rule
 * (`preBindOrigin`), so the guard's list and the auth instance's agree.
 */
const authBaseUrl = (): string => preBindOrigin(process.env)

/** The trusted origins of an auth instance whose base URL and SSO context are known. */
export const trustedOriginsOf = (
  baseURL: string,
  authConfig: Auth | undefined,
  envLookup: Parameters<typeof ssoTrustedOrigins>[1]
): string[] => [baseURL, ...ssoTrustedOrigins(authConfig, envLookup), ...resolveCorsOrigins()]

/** The origins trusted for every cookie-bearing write: the app's own, and `SOVRIUM_CORS_ORIGINS`. */
const ownTrustedOrigins = (baseURL: string): string[] => [baseURL, ...resolveCorsOrigins()]

/** Apple's own origin, the one its sign-in page posts its answer from. */
export const APPLE_ORIGIN = 'https://appleid.apple.com'

/** Where Apple posts its answer back: the auth library's callback for Apple. */
export const APPLE_CALLBACK_PATH = '/api/auth/callback/apple'

/**
 * The provider callbacks an identity provider answers by a cross-site form
 * post, each with the one origin it is posted from: Apple's callback from
 * Apple's own site, when the app offers Sign in with Apple
 * (`response_mode=form_post`), and each SAML provider's assertion consumer
 * address from its sign-on URL's origin. The exception is exactly that origin
 * on exactly that path for a `POST`: no other route trusts the provider, and
 * no other site may post to that address. The callback still judges the
 * answer itself, as every callback does.
 */
export const formPostCallbackOrigins = (
  authConfig: Auth | undefined,
  envLookup: Parameters<typeof samlAnswerOrigins>[1] = {}
): ReadonlyMap<string, string> =>
  new Map([
    ...(getStrategy(authConfig, 'oauth')?.providers.includes('apple') === true
      ? [[APPLE_CALLBACK_PATH, APPLE_ORIGIN] as const]
      : []),
    ...samlAnswerOrigins(authConfig, envLookup),
  ])

/**
 * The request's own origin, when its `Origin` is it: the host the request was
 * addressed to (the host a declared proxy forwarded, else `Host`), over the
 * scheme a declared proxy forwarded, else `https`; on a relaxed posture, that
 * host over either scheme. The same test the cross-site guard applies ({@link isAddressedOrigin}); only
 * called with no `BASE_URL` declared. The serialised origin is returned, never
 * the header as sent: the library reads `*` and `?` in a trusted entry as
 * wildcards, so a header such as `https://host?*` would otherwise trust every
 * origin it begins.
 */
const ownOriginOfRequest = (
  request: Request,
  trustedProxyHops: number,
  relaxedTransport: boolean
): string[] => {
  const origin = request.headers.get('origin')
  if (origin === null) return []
  const header = (name: string) => request.headers.get(name) ?? undefined
  const settings = { trustedProxyHops, baseUrl: undefined }
  if (!isAddressedOrigin(origin, header, settings, relaxedTransport)) return []
  const parsed = URL.parse(origin)
  return parsed === null ? [] : [parsed.origin]
}

/**
 * The auth library's trusted origins, read per request: the app's list, plus a
 * form-post callback's one origin for a `POST` to that very callback
 * ({@link formPostCallbackOrigins}), plus the request's own origin
 * ({@link ownOriginOfRequest}) only when no `BASE_URL` is declared: a sign-in
 * behind a proxy with no `BASE_URL` comes from the forwarded public origin,
 * which the static list cannot name. A declared `BASE_URL` names the app's
 * public origin, so any other origin a proxy forwards (an alias host, the
 * `http` form of an `https` address) is not the app's and stays refused.
 * `declaredBaseUrl` follows `declaredBaseUrl` in `process-env/server`: an
 * empty value declares nothing. `relaxedTransport` is the posture
 * (`isTransportRelaxed`): on a secure one the own origin's scheme is compared,
 * on a relaxed one only its host ({@link isAddressedOrigin}).
 */
export const trustedOriginsForRequest =
  (
    origins: readonly string[],
    callbacks: ReadonlyMap<string, string>,
    trustedProxyHops = 0,
    {
      declaredBaseUrl,
      relaxedTransport = false,
    }: { readonly declaredBaseUrl?: string; readonly relaxedTransport?: boolean } = {}
  ) =>
  (request?: Request): string[] => {
    if (request === undefined) return [...origins]
    const own =
      declaredBaseUrl === undefined || declaredBaseUrl === ''
        ? ownOriginOfRequest(request, trustedProxyHops, relaxedTransport)
        : []
    if (request.method !== 'POST' || !URL.canParse(request.url)) return [...origins, ...own]
    const extra = callbacks.get(new URL(request.url).pathname)
    return extra === undefined ? [...origins, ...own] : [...origins, ...own, extra]
  }

/** An origin as a browser writes it in `Origin`, or `undefined` for a value that is not a URL. */
const originOf = (value: string): string | undefined =>
  URL.canParse(value) ? new URL(value).origin : undefined

/**
 * The cross-site guard's trusted origins, normalised as a browser writes them
 * in `Origin` (scheme, host and port; no path, no trailing slash): the app's
 * own and `SOVRIUM_CORS_ORIGINS`, never an identity provider's.
 */
export const appTrustedOrigins = (): readonly string[] =>
  ownTrustedOrigins(authBaseUrl())
    .map(originOf)
    .filter((origin): origin is string => origin !== undefined)

/**
 * The cross-site guard's provider answers ({@link formPostCallbackOrigins}),
 * a SAML provider's sign-on URL resolved against the app's variables.
 */
export const appFormPostCallbackOrigins = (
  authConfig: Auth | undefined,
  appEnv: Parameters<typeof buildSsoContext>[0]
): ReadonlyMap<string, string> =>
  formPostCallbackOrigins(authConfig, buildSsoContext(appEnv, authBaseUrl()).envLookup)

/**
 * The auth instance's `trustedOrigins`: the app's own list with every SSO
 * provider's origin (discovery and key fetches need them), the request's own
 * origin when no `BASE_URL` is declared (`declaredBaseUrl`, the value the
 * instance's `baseURL` was read with), and Apple's origin only for Apple's
 * form post to Apple's callback.
 */
export const authTrustedOrigins = (
  baseURL: string,
  declaredBaseUrl: string | undefined,
  authConfig: Auth | undefined,
  envLookup: Parameters<typeof ssoTrustedOrigins>[1]
): ((request?: Request) => string[]) =>
  trustedOriginsForRequest(
    trustedOriginsOf(baseURL, authConfig, envLookup),
    formPostCallbackOrigins(authConfig, envLookup),
    resolveTrustedProxyHops(process.env),
    { declaredBaseUrl, relaxedTransport: isTransportRelaxed() }
  )
