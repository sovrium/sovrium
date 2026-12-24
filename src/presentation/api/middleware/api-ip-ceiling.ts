/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-address API ceiling: one sliding window per client address, ahead of
 * every session lookup.
 *
 * Every authenticated route extracts the caller's session before it runs, and
 * that extraction is a database lookup (the session cookie, or an API key).
 * Only the records and activity routes had a limit in front of it, so one
 * address could drive unbounded lookups through any other route. This window
 * bounds them all at once.
 *
 * It is deliberately generous — `API_IP_RATE_LIMIT` per
 * `RATE_LIMIT_WINDOW_SECONDS`, default 1200 — so every per-route limit keeps
 * refusing first and a signed-in member's own records budget stays hers. It
 * cannot tell two people behind one address apart (it runs before the session
 * is known), which is why the operator can raise it.
 *
 * Keyed by {@link getRequestRateLimitKey} (an IPv6 client by its /64), so
 * `TRUSTED_PROXY_HOPS` decides which forwarding header is believed, exactly as
 * for sign-in: with no trusted proxy, a forged `X-Forwarded-For` buys no fresh
 * budget.
 *
 * The same budget covers the MCP endpoint wherever `MCP_MOUNT_PATH` mounts it,
 * for every request that carries no token this server signed for it (the
 * endpoint counts its own requests, see {@link mcpAddressCounterOf}), and
 * page, `.md` twin and console requests that carry a credential — the
 * ones that make the page look a session up — every request for a page that
 * reads the app's data, credential or not (counted by the page pipeline, past
 * the anonymous page cache, `admitDataPageAtCeiling`), and every request to a short
 * link (`/l/{slug}`) or a design-system share (`/s/design-system/{token}`),
 * credential or not, since each looks its token up. A request is counted ONCE however
 * many of these mounts it passes (an MCP mount under `/api/` passes two).
 *
 * The limiter is built per server rather than at module level:
 * `serverMode: 'inprocess'` boots many servers in one process, and a
 * module-level window would let one boot's traffic count against the next.
 * Every mount on one server shares one instance, found through the server's
 * own Hono app (every chained `.use`/`.get` returns that same app).
 *
 * Memory: the key is attacker-chosen within the address space a caller can
 * reach. The limiter sweeps out addresses with no request left in the window
 * on its own, at most once per window, so the map never holds more than the
 * addresses seen in the last two windows (see `createSlidingWindowLimiter`).
 */

import { isStaticBuildRequest } from '@/application/ports/services/app-self-dispatch'
import { isBatchedReadEnv } from '@/application/ports/services/batched-read-dispatch'
import { declaresFunctionEndpoint } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import {
  declaresTelemetryProtocol,
  isSentryEnvelopePath,
} from '@/domain/models/app/automations/trigger/webhook-telemetry-service'
import { resolveApiIpRateLimit } from '@/domain/models/process-env/api-ip-rate-limit'
import { isIngestRequest, markIngestRequest } from '@/infrastructure/logging/ingest-request-scope'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRateLimitWindowMs } from '@/presentation/api/auth/auth-route-utils'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { carriesCredential } from '@/presentation/api/middleware/request-credential'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { Context, Hono, MiddlewareHandler, Next } from 'hono'

/**
 * Requests the ceiling has already counted. Keyed by the raw `Request`, which
 * lives exactly as long as the request, so nothing needs clearing.
 */
const counted = new WeakSet<Request>()

/**
 * A fresh ceiling middleware with its own window state. A refused request is
 * NOT recorded, so sustained traffic does not keep pushing the window forward.
 * A request that already passed it (through another mount) passes straight on.
 */
/**
 * One ceiling: `admit` counts a request once and answers the refusal past the
 * ceiling (nothing within it), and `middleware` is the same as a guard.
 */
interface IpCeiling {
  readonly admit: (c: Context) => Response | undefined
  /**
   * Count a request once, whoever defers it, and answer the whole seconds to
   * wait past the ceiling (nothing within it, or when it is not counted here).
   */
  readonly consume: (c: Context) => number | undefined
  readonly middleware: MiddlewareHandler
}

const createIpCeiling = (
  maxRequests: (env: ProcessEnvShape) => number,
  isDeferred: (c: Context) => boolean
): IpCeiling => {
  const limiter = createSlidingWindowLimiter()
  const consume = (c: Context): number | undefined => {
    // A read a batch dispatched in process was counted with its batch, and a
    // page the app's own static build writes comes from no address.
    if (
      counted.has(c.req.raw) ||
      isIngestRequest(c.req.raw) ||
      isBatchedReadEnv(c.env) ||
      isStaticBuildRequest(c.env)
    ) {
      return undefined
    }
    counted.add(c.req.raw)
    const env = requestEnv(c)
    const { limited, retryAfter } = limiter.consume(getRequestRateLimitKey(c), {
      windowMs: getRateLimitWindowMs(env),
      maxRequests: maxRequests(env),
    })
    return limited ? Math.max(1, retryAfter) : undefined
  }
  // A request whose route counts it itself, in its own order, passes the mounts.
  const admit = (c: Context): Response | undefined => {
    if (isDeferred(c)) return undefined
    const retryAfter = consume(c)
    return retryAfter === undefined ? undefined : rateLimitedResponse(c, retryAfter)
  }
  return {
    admit,
    consume,
    middleware: async (c: Context, next: Next) => {
      const refused = admit(c)
      if (refused !== undefined) return refused
      await next()
    },
  }
}

const ceilings = new WeakMap<object, IpCeiling>()

/**
 * The requests each server's routes count themselves (see
 * {@link mcpAddressCounterOf}), registered at boot and read per request.
 */
const deferrals = new WeakMap<object, ReadonlyArray<(c: Context) => boolean>>()

/**
 * The ONE ceiling of the server `hono` belongs to, created on first use with
 * `maxRequests` (`API_IP_RATE_LIMIT` when absent).
 */
const ipCeilingOf = (
  hono: Readonly<Hono>,
  maxRequests?: (env: ProcessEnvShape) => number
): IpCeiling => {
  const existing = ceilings.get(hono)
  if (existing !== undefined) return existing
  const created = createIpCeiling(maxRequests ?? resolveApiIpRateLimit, (c) =>
    (deferrals.get(hono) ?? []).some((deferred) => deferred(c))
  )
  ceilings.set(hono, created)
  return created
}

/** The ceiling's guard, for a mount. */
const ceilingOf = (
  hono: Readonly<Hono>,
  maxRequests?: (env: ProcessEnvShape) => number
): MiddlewareHandler => ipCeilingOf(hono, maxRequests).middleware

/** The first segment of every `/api/<segment>/…` path a route or guard is registered under. */
const ENGINE_SEGMENT = /^\/api\/([^/:*]+)\//

const engineSegments = new WeakMap<object, ReadonlySet<string>>()

/**
 * The `/api/` namespaces the server's own routes claim (`auth`, `tables`, …),
 * read from its route table on the first request, once every route is
 * registered. A `POST /api/auth/envelope` is Better Auth's to answer, not the
 * telemetry route's, and must stay under the ceiling like any auth request.
 */
const engineSegmentsOf = (hono: Readonly<Hono>): ReadonlySet<string> => {
  const existing = engineSegments.get(hono)
  if (existing !== undefined) return existing
  const segments = new Set(
    hono.routes.flatMap((route) => {
      const segment = ENGINE_SEGMENT.exec(route.path)?.[1]
      return segment === undefined ? [] : [segment]
    })
  )
  engineSegments.set(hono, segments)
  return segments
}

/**
 * Mark a `POST` to the Sentry envelope path as a telemetry ingest request,
 * ahead of every `/api/*` guard. Ingest is OUTSIDE this ceiling: every app on
 * a shared host reports through one address, and a Sentry-compatible client
 * mutes all of its reporting for the `Retry-After` it is given, so one
 * address budget would silence a whole host. Each sender has its own budget
 * instead, counted by the protocol route once its key is known.
 *
 * A path whose `<project>` segment is a namespace of the engine's own routes
 * is NOT marked, so no other route answering under `/api/<x>/envelope`
 * escapes the ceiling through this exemption. A sender whose project segment
 * happens to equal one is still served by the telemetry route (which marks
 * the request itself); it is merely counted against the ceiling as well.
 */
const isSentryIngest = (hono: Readonly<Hono>, c: Context): boolean =>
  c.req.method === 'POST' &&
  isSentryEnvelopePath(c.req.path) &&
  !engineSegmentsOf(hono).has(c.req.path.split('/')[2] ?? '')

const markSentryIngestOf =
  (hono: Readonly<Hono>): MiddlewareHandler =>
  async (c, next) => {
    if (isSentryIngest(hono, c)) markIngestRequest(c.req.raw)
    await next()
  }

/**
 * Mount the ceiling on every path that can reach a session lookup: all of
 * `/api/*` (the health check is registered earlier and never reaches it;
 * Better Auth's `/api/auth/*` is registered later and does), and — when the
 * app has `auth` — the form routes, canonical and custom-path (a form's
 * `path` and every address under it, its results page included), which
 * extract a session too; without it, only the posts to those addresses (a password typed
 * at a form's prompt) and the readings of a quiz's result page (a guessed
 * result link is a lookup of the ledger, with or without accounts). When the
 * app declares a function endpoint, every request to `/fn/*` too, whatever its
 * method, ahead of the session lookup and of the endpoint's own `rateLimit`.
 * One middleware instance, so all of them share ONE budget per address.
 */
export const applyApiIpCeiling = <T extends Hono>(
  hono: T,
  app: App,
  authConfigured: boolean,
  /**
   * The requests one address may make per window, read from the request's
   * environment; `API_IP_RATE_LIMIT` when absent.
   */
  maxRequests?: (env: ProcessEnvShape) => number
): T => {
  const ceiling = ceilingOf(hono, maxRequests)
  const marked = declaresTelemetryProtocol(app.automations, 'sentry')
    ? (hono.use('/api/*', markSentryIngestOf(hono)) as T)
    : hono
  const withApi = marked.use('/api/*', ceiling) as T
  const withFunctions = declaresFunctionEndpoint(app)
    ? (withApi.use('/fn/*', ceiling) as T)
    : withApi
  const mount = (acc: T, path: string): T =>
    (authConfigured ? acc.use(path, ceiling) : acc.on('POST', path, ceiling)) as T
  // Without `auth` the GETs are not counted, but a result page's still is.
  const result = (acc: T, path: string): T =>
    (authConfigured ? acc : acc.on('GET', `${path}/result/:token`, ceiling)) as T
  return (app.forms ?? []).reduce<T>(
    (acc, form) =>
      typeof form.path === 'string'
        ? result(mount(mount(acc, form.path), `${form.path}/*`), form.path)
        : acc,
    result(mount(withFunctions, '/forms/*'), '/forms/:name')
  )
}

/** The methods that only read: off the API, a request sent with one waits as a page load. */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD'])

/** A `POST /v1/logs` the app ingests: each sender has its own budget, never its address's. */
const isOtlpIngest = (app: App, c: Context): boolean =>
  c.req.method.toUpperCase() === 'POST' &&
  c.req.path === '/v1/logs' &&
  declaresTelemetryProtocol(app.automations, 'otlp-logs')

/**
 * Whether the ceiling counts `c` ahead of the line: every API request the
 * `/api/*` mount below would count, and every write off the API that carries
 * a credential, which admission ranks as the reader's own action (a form
 * post, a function endpoint, a short link: each counted by its own mount
 * otherwise, after the line). The credential is read by presence, so one
 * sent with any value buys that ranking only within its address's budget.
 */
const countsAheadOfAdmission = (hono: Readonly<Hono>, app: App, c: Context): boolean => {
  const method = c.req.method.toUpperCase()
  const { path } = c.req
  if (method === 'OPTIONS') return false
  if (!path.startsWith('/api/')) {
    return !READ_METHODS.has(method) && carriesCredential(c) && !isOtlpIngest(app, c)
  }
  const ingests = declaresTelemetryProtocol(app.automations, 'sentry') && isSentryIngest(hono, c)
  return path !== '/api/health' && !ingests
}

/**
 * The ceiling ahead of the instance's admission line, mounted by the guard
 * chain right before it: a request is counted when it ARRIVES, in memory and
 * reading nothing, and past its address's budget it is answered `429` at once
 * instead of taking a place in line. It counts what a later mount would count
 * ({@link countsAheadOfAdmission}), once (that mount then passes it on):
 * never the health probe, a preflight, a telemetry envelope or log batch the
 * app ingests, nor a request the MCP endpoint counts itself. The chain keeps
 * the paths outside admission away from it.
 */
export const apiIpCeilingAheadOfAdmission =
  (hono: Readonly<Hono>, app: App): MiddlewareHandler =>
  async (c, next) => {
    if (!countsAheadOfAdmission(hono, app, c)) return next()
    const refused = ipCeilingOf(hono).admit(c)
    if (refused !== undefined) return refused
    await next()
  }

/** The methods the MCP endpoint answers (Hono answers `HEAD` with the `GET` route). */
const MCP_METHODS: ReadonlySet<string> = new Set(['POST', 'GET', 'HEAD', 'DELETE'])

/**
 * Whether `c` is a request the MCP endpoint mounted at `mountPath` answers: the
 * exact path its routes match (Hono is strict about a trailing slash) and a
 * method they serve. Any other request to that path is no MCP call: it is
 * counted and ranked as every other request is.
 */
export const isMcpEndpointRequest = (c: Context, mountPath: string): boolean =>
  MCP_METHODS.has(c.req.method) && c.req.path === mountPath

/**
 * The MCP endpoint's own count against the ceiling, wherever `MCP_MOUNT_PATH`
 * mounts it (under `/api/` included). Every other mount lets a request to it
 * pass uncounted, because the endpoint counts in its own order: a request
 * carrying a token this server signed for it is never counted against its
 * address (it spends its account's MCP budget instead), and one carrying no
 * valid token is (`mcp/request-gate.ts`). Answers the whole seconds to wait
 * once the address is past the ceiling, for the endpoint's own refusal shape.
 */
export const mcpAddressCounterOf = (
  hono: Readonly<Hono>,
  mountPath: string
): ((c: Context) => number | undefined) => {
  // Only what an MCP route answers, so a request no MCP route answers is never
  // let past the other mounts uncounted.
  const isMcpRequest = (c: Context): boolean => isMcpEndpointRequest(c, mountPath)
  deferrals.set(hono, [...(deferrals.get(hono) ?? []), isMcpRequest])
  const ceiling = ipCeilingOf(hono)
  return (c) => ceiling.consume(c)
}

/**
 * Mount the ceiling ahead of a route outside `/api/*` that looks a token from
 * its path up in a store (a short link, a design-system share), for EVERY
 * request: such a lookup happens whether or not the request carries a
 * credential, so the credentialed-only page mount below does not bound it. A
 * request already counted elsewhere passes straight on.
 */
export const applyTokenLookupIpCeiling = <T extends Hono>(
  hono: T,
  methods: readonly ('GET' | 'POST')[],
  path: string
): T => hono.on([...methods], path, ceilingOf(hono)) as T

/** Built assets: never a page, never a lookup, never counted. */
const isStaticAssetPath = (path: string): boolean => path.startsWith('/assets/')

/**
 * Mount the ceiling ahead of the page, `.md` twin and console routes, for the
 * requests that carry a credential. One that carries none triggers no lookup,
 * so it is neither counted nor refused — a public audience behind one address
 * never spends the budget, and the page cache keeps serving it.
 */
export const applyCredentialedPageIpCeiling = <T extends Hono>(hono: T): T => {
  const ceiling = ceilingOf(hono)
  return hono.use('*', async (c, next) => {
    if (isStaticAssetPath(c.req.path) || !carriesCredential(c)) {
      await next()
      return
    }
    return ceiling(c, next)
  }) as T
}

/**
 * Whether `c` is a page the app's own static build dispatched to write it,
 * read off the in-process mark on its `env` alone (never a header or a missing
 * address): such a page is neither counted here nor spends a read budget.
 */
export const isStaticBuildPage = (c: Context): boolean => isStaticBuildRequest(c.env)

/**
 * Count a request for a page that reads the app's data (a table, a view or a
 * system source) against its address's ceiling, signed in or not, and answer
 * the refusal past it: called at the door of such a page, after the anonymous
 * page cache had nothing to serve and before anything is read. A request the
 * ceiling already counted (one carrying a credential) is not counted again.
 * `hono` is the server the page routes are chained on.
 */
export const admitDataPageAtCeiling = (c: Context, hono: Readonly<Hono>): Response | undefined =>
  ipCeilingOf(hono).admit(c)
