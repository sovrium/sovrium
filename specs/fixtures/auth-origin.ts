/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { isBehindDeclaredProxy } from '@/domain/kernel/url/request-base-url'
import { resolveTrustedProxyHops } from '@/domain/models/process-env/proxy'
import { resolveBindHost } from '@/domain/models/process-env/server-lifecycle'
import type { APIRequestContext } from '@playwright/test'

/**
 * A spec's `POST` to the auth routes, sent as a browser on the app's page
 * sends it: naming the `Origin` of the page it is sent from (DEC-1795, point 5).
 *
 * On a strict posture (a public origin, or a declared proxy) the auth library
 * refuses a cookie-bearing `POST` that names no origin, and judges a sign-in or
 * sign-up that names one. A spec's requests carry the cookie of its earlier
 * sign-up, so without this every sign-in, consent or registration after the
 * first would be refused there. On a relaxed (loopback) posture the check is
 * off and the header changes nothing.
 *
 * Which origin: the one a browser would be on. When the server was booted with
 * a `BASE_URL`, the operator has named the app's public address, the only one
 * the auth library then trusts; a browser on the app is on that address, so
 * its origin is sent. Otherwise the app is reached at the address the harness
 * calls, over the scheme the engine reads as the request's own: `https` on a
 * strict posture (a declared proxy, or a bind that is not loopback, without
 * the master opt-out), where the session cookie is `Secure` and the origin
 * judges compare the scheme; the address's own `http` on a relaxed one.
 *
 * A caller that names `origin` itself (a forged one, or `''` to send none)
 * keeps its own: the specs that probe the origin check say what they send.
 * Only `POST`s to the server's own `/api/auth/` routes are touched; every other
 * request goes out as the spec wrote it.
 */

/** The options of a request context's `post`. */
type PostOptions = Parameters<APIRequestContext['post']>[1]

/** A boot environment, as a spec passes it in `startServerWithSchema(…, { env })`. */
type BootEnv = Readonly<Record<string, string | undefined>> | undefined

/**
 * Whether a server booted with `env` and no `BASE_URL` runs the strict
 * transport posture, read the way the engine reads it (`isTransportRelaxed` in
 * `security-posture.ts`): not when the master opt-out `SOVRIUM_ALLOW_INSECURE`
 * holds `1` or `true` (any case, outer whitespace ignored; any other non-empty
 * value refuses the boot); otherwise when a proxy is declared
 * (`TRUSTED_PROXY_HOPS` decoding to 1 or more, an invalid value reading as 0)
 * or the bind host (`SOVRIUM_BIND_HOST`, else `localhost`; `HOSTNAME` is not
 * read) is not loopback. The decoders are the engine's own.
 */
const isStrictWithoutBaseUrl = (env: BootEnv): boolean => {
  const source = env ?? {}
  if (/^(?:1|true)$/i.test((source['SOVRIUM_ALLOW_INSECURE'] ?? '').trim())) return false
  return (
    isBehindDeclaredProxy(resolveTrustedProxyHops(source)) ||
    !isLoopbackHostname(resolveBindHost(source).host)
  )
}

/**
 * The origin a browser on the app sends: the declared `BASE_URL`'s, else the
 * server address's, over `https` when the posture is strict
 * ({@link isStrictWithoutBaseUrl}) and its own scheme when relaxed. An empty
 * `BASE_URL` declares nothing, the engine's own rule (`declaredBaseUrl`); a
 * value that is not a URL fails the boot before any request, so it falls back
 * to the server address rather than throw here.
 */
export const browserOriginOf = (serverUrl: string, env: BootEnv): string => {
  const declared = env?.['BASE_URL']
  const parsed = declared === undefined || declared === '' ? null : URL.parse(declared)
  if (parsed !== null) return parsed.origin
  const address = new URL(serverUrl)
  return isStrictWithoutBaseUrl(env) ? `https://${address.host}` : address.origin
}

/** Whether `headers` already names an `origin`, in any case. */
const namesOrigin = (headers: Readonly<Record<string, string>> | undefined): boolean =>
  headers !== undefined && Object.keys(headers).some((name) => name.toLowerCase() === 'origin')

/**
 * `options` with `origin` ({@link browserOriginOf}) added to a `POST` to the
 * server's own auth routes (`url` is absolute) that names none.
 */
export const withBrowserOriginOnAuthPost = (
  url: string,
  options: PostOptions,
  server: { readonly url: string; readonly origin: string }
): PostOptions => {
  if (!url.startsWith(`${server.url}/api/auth/`) || namesOrigin(options?.headers)) return options
  return { ...options, headers: { origin: server.origin, ...options?.headers } }
}
