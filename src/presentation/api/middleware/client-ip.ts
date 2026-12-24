/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getConnInfo } from '@hono/bun'
import {
  automationCallerKey,
  selfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import {
  CLIENT_IP_FALLBACK,
  clientAddressNoticeOf,
  resolveClientAddress,
  resolveCountryGateAddress,
  resolveVouchedAddress,
  type ClientAddressNotice,
  type ClientAddressSettings,
  type HeaderReader,
} from '@/domain/kernel/url/client-ip'
import { toRateLimitKey } from '@/domain/kernel/url/rate-limit-key'
import {
  parseTrustedProxyHops,
  resolveTrustedClientIpHeader,
  TRUSTED_PROXY_HOPS_DEFAULT,
} from '@/domain/models/process-env/proxy'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { Context } from 'hono'

/**
 * Request-scoped reading of the client's address for Hono.
 *
 * The rule itself is pure and lives in `@/domain/kernel/url/client-ip`; this
 * module feeds it the request's headers, the connection's peer and the
 * operator's declarations (`TRUSTED_PROXY_HOPS`, `TRUSTED_CLIENT_IP_HEADER`),
 * and writes the three notices an operator needs, each once per process.
 *
 * Besides the pure rule, it is the only reader of a forwarding header and of
 * the connection's peer in `src/` (a unit test reads the tree to hold that).
 * It lives under `api/middleware/` because that is the one element type the
 * ESLint layer boundaries let API routes, other middleware and the server's
 * composition reach.
 */

let cachedHops: number | undefined
let cachedSettings: ClientAddressSettings | undefined

/**
 * Hop count for this process, decoded once. Every caller judging a forwarding
 * header reads it here, so they all agree with the address this module keys on.
 *
 * A present-but-invalid `TRUSTED_PROXY_HOPS` throws out of the domain parser.
 * Here that is caught and degraded to the safe default rather than 500-ing
 * every request: refusing to serve is a worse outcome than keying strictly, and
 * the error is logged so the operator can see the cause.
 *
 * @param env - the environment of the request that decodes it first
 */
export const trustedProxyHops = (env: ProcessEnvShape): number => {
  if (cachedHops !== undefined) return cachedHops
  const resolved = ((): number => {
    try {
      return parseTrustedProxyHops(env)
    } catch (error) {
      logError(
        '[client-ip] TRUSTED_PROXY_HOPS is not a valid hop count, falling back to 0 (no forwarding header trusted)',
        error
      )
      return TRUSTED_PROXY_HOPS_DEFAULT
    }
  })()
  cachedHops = resolved
  return resolved
}

/** The operator's declarations for this process, decoded once, from the environment of `c`. */
export const clientAddressSettings = (c: Context): ClientAddressSettings => {
  if (cachedSettings !== undefined) return cachedSettings
  const env = requestEnv(c)
  const settings: ClientAddressSettings = {
    trustedProxyHops: trustedProxyHops(env),
    clientIpHeader: resolveTrustedClientIpHeader(env),
  }
  cachedSettings = settings
  return settings
}

/** The sentence each notice writes to the server log. */
export const clientAddressNoticeText = (notice: ClientAddressNotice): string => {
  switch (notice.kind) {
    case 'undeclared-proxy':
      return "[client-ip] a request carried a forwarding header (X-Forwarded-For, Forwarded, X-Real-IP or CF-Connecting-IP) but TRUSTED_PROXY_HOPS is unset, so it was ignored and the client address is the connecting peer. If this app sits behind a reverse proxy, set TRUSTED_PROXY_HOPS to the number of proxies in front of it (Caddy, nginx, Traefik, Scalingo or Fly: 1; Cloudflare in front of your own proxy: 2), and TRUSTED_CLIENT_IP_HEADER if your proxy writes the client's address only into a header such as CF-Connecting-IP or X-Real-IP."
    case 'short-chain':
      return `[client-ip] a request carried ${notice.header} but its X-Forwarded-For holds fewer entries than TRUSTED_PROXY_HOPS (${notice.hops}), so ${notice.header} was not read and the client address is the connecting peer. If your proxy writes the client's address only into ${notice.header}, set TRUSTED_CLIENT_IP_HEADER=${notice.header}.`
    case 'no-named-address':
      return `[client-ip] a request arrived without a single address in ${notice.header} (TRUSTED_CLIENT_IP_HEADER), so the client address is the connecting peer. Check that every request reaches the app through the proxy that sets ${notice.header}.`
  }
}

/**
 * A notice writer that writes each kind of notice once, whatever the request
 * that shows it next: a log line per request would bury the server log.
 */
export const makeClientAddressNotifier = (
  write: (line: string) => void
): ((notice: ClientAddressNotice | undefined) => void) => {
  const written = new Set<ClientAddressNotice['kind']>()
  return (notice) => {
    if (notice === undefined || written.has(notice.kind)) return
    written.add(notice.kind)
    write(clientAddressNoticeText(notice))
  }
}

const notify = makeClientAddressNotifier((line) => logWarning(line))

/** The request's headers, read case-insensitively. */
const headerReaderOf =
  (c: Context): HeaderReader =>
  (name) =>
    c.req.header(name)

/**
 * Peer address of the underlying connection, or `undefined` when the adapter
 * cannot supply one.
 *
 * `getConnInfo` throws when `c.env` does not carry the Bun server (which is the
 * case under some test and SSG entrypoints) and can also return an empty
 * `remote`, so both are handled rather than trusted.
 */
const socketPeerOf = (c: Context): string | undefined => {
  try {
    return getConnInfo(c).remote.address
  } catch {
    return undefined
  }
}

/**
 * The automation whose request to the app's own origin this is, read off the
 * in-process mark on `env` alone: no header, query or body can claim it.
 */
const inProcessCaller = (c: Context): string | undefined =>
  selfDispatchMark(c.env)?.caller?.automation

/** The key prefix only an in-process request carries; an address spelling it is no address. */
const AUTOMATION_KEY_PREFIX = automationCallerKey('')

/**
 * The address to key rate limits, spam guards and abuse counters on: the
 * vouched address, else the connection's peer, else a constant.
 *
 * Always returns a usable key — never `undefined` — so no caller can
 * accidentally skip a limiter because an address was missing. A request an
 * automation made to the app's own origin, in process, has no address: it is
 * keyed `automation:<name>` under every budget, a key no address can produce.
 */
export const getRequestClientIp = (c: Context): string => {
  const caller = inProcessCaller(c)
  if (caller !== undefined) return automationCallerKey(caller)
  const header = headerReaderOf(c)
  const settings = clientAddressSettings(c)
  notify(clientAddressNoticeOf(header, settings))
  const { clientAddress } = resolveClientAddress(header, socketPeerOf(c), settings)
  return clientAddress.startsWith(AUTOMATION_KEY_PREFIX) ? CLIENT_IP_FALLBACK : clientAddress
}

/**
 * The client address to STORE for this request (a form submission's address,
 * a draft's hashed address), or `undefined` when it has none: a request an
 * automation made to the app's own origin, in process, came from no address,
 * so nothing records `127.0.0.1` or any other for it.
 */
export const getRequestStoredIp = (c: Context): string | undefined =>
  inProcessCaller(c) === undefined ? getRequestClientIp(c) : undefined

/**
 * The key every per-address rate limit counts this request under: the client
 * address from {@link getRequestClientIp}, with an IPv6 address widened to its
 * /64 and an IPv4-mapped one keyed as its IPv4 address (`toRateLimitKey`).
 *
 * For COUNTING only. Anything that stores or shows the caller's address (the
 * activity log, sessions, form submissions) keeps {@link getRequestClientIp}.
 */
export const getRequestRateLimitKey = (c: Context): string => toRateLimitKey(getRequestClientIp(c))

/**
 * The address a declared proxy vouched for, or `undefined` when none did.
 *
 * Deliberately does NOT fall back to the transport peer. Rate limiting wants an
 * address for every request; comparing a stored address against a live one only
 * makes sense when both were derived the same way. Handing the peer to such a
 * comparison silently turns "no information" into "different information".
 */
export const getRequestTrustedClientIp = (c: Context): string | undefined =>
  resolveVouchedAddress(headerReaderOf(c), clientAddressSettings(c))

/**
 * The address a form's country rule may look up, or `undefined` when none may:
 * behind a declared proxy, only the vouched address; with none declared, the
 * connection's peer unless the request carries a forwarding header; never for
 * a request an automation made in process.
 */
export const getRequestCountryAddress = (c: Context): string | undefined =>
  inProcessCaller(c) === undefined
    ? resolveCountryGateAddress(headerReaderOf(c), socketPeerOf(c), clientAddressSettings(c))
    : undefined
