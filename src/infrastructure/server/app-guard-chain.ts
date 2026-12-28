/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guard chain `createHonoApp` mounts first, in its one fixed order.
 *
 * Extracted from `compose-hono-app.ts` so the composition root reads as its
 * phases. The ORDER below is the security contract, and several waves have
 * each placed one link in it on purpose: the domain services lead, then the
 * request id, the security headers and same-origin framing (which only wrap),
 * then `localHostNames` (the first link that can ANSWER), then the preview
 * gate, then the cross-site request guard, then the listed origins' CORS
 * answer, then the per-address ceiling, the admission line and the door of
 * request bodies, then the query-count and catalog boxes. Do not reorder; add a link only with the
 * reason it sits where it does.
 *
 * This file may not import presentation — only `compose-hono-app.ts` may — so
 * the six presentation pieces the chain needs (the cross-site guard, the CORS
 * answer, the per-address ceiling, the MCP endpoint's admission screen, the
 * rules request bodies are held to and the canonical API 404 body) arrive as
 * parameters from the root.
 */

import { Context } from 'effect'
import { requestId } from 'hono/request-id'
import { ForeignWrites } from '@/application/ports/services/foreign-writes'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { ServerEnv } from '@/application/ports/services/server-env'
import { functionEndpointOrigins } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import {
  busyPageSpeakerFor,
  type BusyPageSpeaker,
} from '@/domain/models/app/languages/busy-page-words-service'
import {
  DESKTOP_FRAME_ORIGIN_LIMIT,
  desktopFrameSources,
} from '@/domain/models/app/pages/desktop-frame-sources-service'
import { selfFramedPaths } from '@/domain/models/app/pages/self-framed-paths-service'
import {
  isDesktopSessionArmed,
  type BoundAddress,
} from '@/domain/models/process-env/desktop-session'
import { isDevPublicEnabled, parseDevNoticeEnvConfig } from '@/domain/models/process-env/dev-notice'
import { parseFrameAncestors } from '@/domain/models/process-env/preview'
import { storagePublicAddressOf } from '@/domain/models/process-env/storage/storage-public-address'
import {
  appFormPostCallbackOrigins,
  appTrustedOrigins,
} from '@/infrastructure/auth/better-auth/trusted-origins'
import { logWarning } from '@/infrastructure/logging/logger'
import { admissionPlaceOf } from '@/infrastructure/server/admission-classes'
import { isApiPath } from '@/infrastructure/server/api-error-envelope'
import { declareBusyPageSpeaker } from '@/infrastructure/server/busy-page'
import { catalogRequestCacheMiddleware } from '@/infrastructure/server/middleware/catalog-request-cache'
import { dbQueryCountMiddleware } from '@/infrastructure/server/middleware/db-query-count-header'
import { localHostNames } from '@/infrastructure/server/middleware/local-host-names'
import { noindexPosture } from '@/infrastructure/server/middleware/noindex-posture'
import { previewGate } from '@/infrastructure/server/middleware/preview-gate'
import { replicaReadRoutingMiddleware } from '@/infrastructure/server/middleware/replica-read-routing'
import {
  requestAdmissionMiddleware,
  type RequestAdmissionOptions,
} from '@/infrastructure/server/middleware/request-admission'
import {
  requestBodyDoor,
  type RequestBodyDoor,
} from '@/infrastructure/server/middleware/request-body-door'
import {
  sameOriginFraming,
  securityHeadersFor,
} from '@/infrastructure/server/middleware/security-headers'
import { serverTimingMiddleware } from '@/infrastructure/server/middleware/server-timing-header'
import { statementAbandonmentMiddleware } from '@/infrastructure/server/middleware/statement-abandonment'
import { writeAdmissionMiddleware } from '@/infrastructure/server/middleware/write-admission'
import { streamedBodyRouteOf } from '@/infrastructure/server/request-phase-owners'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { ServerState } from '@/infrastructure/server/server-state'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { RequestBodyRules } from '@/application/ports/contracts/request-body-rule'
import type { ScreenedAdmission } from '@/application/ports/contracts/screened-admission'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { Hono, Context as HonoContext, MiddlewareHandler } from 'hono'

/** The canonical `/api/*` 404 body, supplied by the composition root. */
export type ApiNotFoundBody = (message?: string) => object

/** Everything {@link mountGuardChain} reads, supplied by `createHonoApp`. */
export interface GuardChainInputs {
  readonly app: App
  readonly domainContext: DomainContext
  /** Where the operator console is mounted, so a request from it is told from the app's own. */
  readonly consoleBasePaths: readonly string[]
  readonly renderNotFoundPage: HonoAppConfig['renderNotFoundPage']
  readonly notFoundBody: ApiNotFoundBody
  /** `crossSiteRequestGuard`, a presentation middleware factory. */
  readonly crossSiteGuardFor: (
    trustedOrigins: readonly string[],
    formPostCallbacks: ReadonlyMap<string, string>,
    functionOrigins: ReadonlyMap<string, readonly string[]>
  ) => MiddlewareHandler
  /** `apiIpCeilingAheadOfAdmission`, the per-address ceiling's link ahead of the line. */
  readonly addressCeilingFor: (hono: Readonly<Hono>) => MiddlewareHandler
  /** `dataApiCorsLink`, the listed origins' CORS answer on the data API. */
  readonly listedOriginCors: MiddlewareHandler
  /**
   * The routes the admission line ranks by what their request proves, first
   * match first: `mcpAdmissionScreenFor` (the MCP endpoint by its token, when
   * served over HTTP) and `automationAdmissionScreenFor` (a webhook or relay
   * the app declares).
   */
  readonly screenedAdmissionFor: (hono: Readonly<Hono>) => readonly ScreenedAdmission<HonoContext>[]
  /** `requestBodyRulesFor`: what each request's body is held to, and its refusal. */
  readonly bodyRules: RequestBodyRules<HonoContext>
  /** Where the server listens, when it says (`ServerConfig.listener`). */
  readonly listener?: BoundAddress
}

/** The origins `SOVRIUM_FRAME_ANCESTORS` names; the boot check already refused a bad value. */
const framingOriginsOf = (
  env: Readonly<Record<string, string | undefined>>
): readonly string[] | undefined => {
  const parsed = parseFrameAncestors(env['SOVRIUM_FRAME_ANCESTORS'])
  return parsed._tag === 'Origins' ? parsed.origins : undefined
}

/**
 * The platform's ordinary not-found answer of the request's family, drawn
 * WITHOUT the app: the app's own `/404` page can carry its name, navigation,
 * data bindings and analytics beacon, none of which a request the server
 * refuses to serve may see.
 */
const platformNotFound =
  (renderNotFoundPage: HonoAppConfig['renderNotFoundPage'], notFoundBody: ApiNotFoundBody) =>
  async (c: HonoContext): Promise<Response> =>
    isApiPath(c.req.path) ? c.json(notFoundBody(), 404) : c.html(await renderNotFoundPage(), 404)

/**
 * The preview gate when `SOVRIUM_PREVIEW_TOKEN` is set; else the noindex
 * posture when a dev-mode instance is public on purpose (`SOVRIUM_DEV_PUBLIC`);
 * else a pass-through. The gate already wears the posture on what it admits.
 * Its refusal is the platform's ordinary not-found answer of the request's
 * family, drawn WITHOUT the app: the app's own `/404` page can carry its name,
 * navigation, data bindings and analytics beacon, all of which a hidden
 * preview must not show to a request that has not been admitted.
 */
const mountPreviewGate = (
  notFound: (c: HonoContext) => Promise<Response>,
  token: string | undefined,
  env: ProcessEnvShape
): MiddlewareHandler => {
  if (token === undefined) {
    return isDevPublicEnabled(parseDevNoticeEnvConfig(env)) ? noindexPosture : (_c, next) => next()
  }
  return previewGate({ token, notFound })
}

/** Whether `c` reaches a route that streams its body: a bucket upload, a form post carrying files. */
const streamsItsBodyOn =
  (honoApp: object) =>
  (c: HonoContext): boolean =>
    streamedBodyRouteOf(honoApp)?.(c.req.method, c.req.path, c.req.header('content-type')) === true

/**
 * Mount the guard chain on `honoApp`, in order.
 *
 * Request correlation ID — mounted right after the domain services so every
 * downstream middleware, route handler, and error handler can read a single
 * stable `c.get('requestId')` (and the response carries an `X-Request-Id`
 * header). Chained with the security headers (HSTS, report-only CSP,
 * Permissions-Policy, X-Frame-Options, nosniff, …) so every response carries
 * them — config + rationale live in ./middleware/security-headers.
 *
 * The per-request DB query-count seam is mounted after the guards so the
 * AsyncLocalStorage box wraps EVERYTHING downstream — Better Auth's
 * /api/auth/* handler, the getSession middleware, the analytics-purge
 * middleware, and every route. The box opens UNCONDITIONALLY (it feeds the
 * `db.query.per_request` histogram and the root-span `db.query.count`
 * attribute); only the client-visible `X-Sovrium-Db-Queries` header is gated
 * by `SOVRIUM_DB_QUERY_HEADER` (default OFF — anti-enumeration, see
 * ./middleware/db-query-count-header).
 *
 * The per-request CATALOG memo follows, needing the same total coverage: the
 * `deleted_at` probes it collapses sit inside repository transactions with no
 * request context of their own. It is unconditional and has no env toggle — it
 * changes no answer, only how many round-trips producing it costs (measured: a
 * record listing goes 9 → 8 statements). See ./middleware/catalog-request-cache.
 *
 * The domain services lead the chain. They are the services `createServer`
 * resolved ONCE from its `ManagedRuntime`, and publishing them per request is
 * what lets a handler write `provideDomain(c, program)` instead of rebuilding
 * its folder's layers on every call. Nothing downstream depends on ordering
 * here — the value is constant for the life of the server — but leading the
 * chain means no route can be registered ahead of it. See ./domain-runtime.
 */
/**
 * The words of `app`'s busy page, declared on `honoApp` for the listener's
 * idle guard and handed to the admission line: the reader's language, at the
 * door and past the guard alike.
 */
const busyPageSpeakerOn = (honoApp: Readonly<Hono>, app: App): BusyPageSpeaker => {
  const speaker = busyPageSpeakerFor(app.languages)
  declareBusyPageSpeaker(honoApp, speaker)
  return speaker
}

/** What `honoApp`'s admission line takes from it: its busy page's words, the door of its bodies. */
const lineOptionsOn = (
  honoApp: Readonly<Hono>,
  app: App,
  bodyDoor: RequestBodyDoor
): RequestAdmissionOptions => ({ speaker: busyPageSpeakerOn(honoApp, app), bodyDoor })

/**
 * What a page may frame inside the desktop app (its `frame-src`): itself, the
 * players the engine draws, the https sites the app's frames name and the
 * storage's public origin. Only for a server the desktop app's own sessions
 * would be served on (the marker and a strictly local origin,
 * `isDesktopSessionArmed`); `undefined` otherwise: no `frame-src`. An app over
 * the limit is said once, by count only.
 */
export const desktopFrameSourcesOf = (
  { app, listener }: Pick<GuardChainInputs, 'app' | 'listener'>,
  env: ProcessEnvShape,
  warn: (message: string) => void = logWarning
): readonly string[] | undefined => {
  if (!isDesktopSessionArmed(env, listener)) return undefined
  const { sources, overLimit } = desktopFrameSources(app, storagePublicAddressOf(env))
  if (overLimit !== undefined)
    warn(
      `[security] the app's pages frame ${String(overLimit)} sites, over the ${String(DESKTOP_FRAME_ORIGIN_LIMIT)} the desktop app lists; its pages frame only themselves and the video players there`
    )
  return sources
}

/** The line this server's requests wait in, asking `bodyDoor` what a body is held to. */
const admissionFor = (
  honoApp: Readonly<Hono>,
  { app, domainContext, screenedAdmissionFor }: GuardChainInputs,
  env: ProcessEnvShape,
  bodyDoor: RequestBodyDoor
) =>
  requestAdmissionMiddleware(
    Context.get(domainContext, ServerState),
    env,
    screenedAdmissionFor(honoApp),
    lineOptionsOn(honoApp, app, bodyDoor)
  )

export const mountGuardChain = (
  honoApp: Readonly<Hono>,
  inputs: GuardChainInputs
): Readonly<Hono> => {
  const { app, domainContext, renderNotFoundPage, notFoundBody, crossSiteGuardFor } = inputs
  const addressCeiling = inputs.addressCeilingFor(honoApp)
  // This server's environment, as its domain runtime was built with it.
  const env = Context.get(domainContext, ProcessEnv)
  const frameAncestors = framingOriginsOf(env)
  const bodyDoor = requestBodyDoor(inputs.bodyRules, streamsItsBodyOn(honoApp))
  return (
    honoApp
      .use('*', domainContextMiddleware(domainContext, app, inputs.consoleBasePaths))
      .use('*', requestId())
      .use('*', securityHeadersFor(frameAncestors, desktopFrameSourcesOf(inputs, env)))
      .use('*', sameOriginFraming(selfFramedPaths(app), frameAncestors))
      // A strictly local server answers only the machine's own names: the first
      // link that can ANSWER, so a request under a rebound name reaches nothing,
      // the health route included. See ./middleware/local-host-names.
      .use('*', localHostNames(platformNotFound(renderNotFoundPage, notFoundBody)))
      // The preview gate ([internal ref] D2). Nothing above it answers but the host
      // check (they only wrap), so it judges every request before a cache, a
      // static file, auth, a realtime upgrade or a webhook can.
      .use(
        '*',
        mountPreviewGate(
          platformNotFound(renderNotFoundPage, notFoundBody),
          Context.get(domainContext, ServerEnv).previewToken,
          env
        )
      )
      // A cookie-bearing state change or live subscription another site sent is
      // refused here, ahead of every session lookup and every route — the
      // non-API form posts included. See
      // `presentation/api/middleware/cross-site-request-guard.ts`.
      .use(
        '*',
        crossSiteGuardFor(
          appTrustedOrigins(),
          appFormPostCallbackOrigins(app.auth, app.env),
          functionEndpointOrigins(app)
        )
      )
      // The listed origins' CORS answer, ahead of the ceiling and the line: a
      // refusal there (429, 503) still reads as one to the listed origin's
      // script, and its preflight never waits. See
      // `presentation/api/middleware/data-api-cors.ts`.
      .use('*', inputs.listedOriginCors)
      // One address past its budget (`API_IP_RATE_LIMIT`) is answered 429 here,
      // counted in memory at arrival, so its excess never takes a place in the
      // line below. What admission lets through at once is not counted here.
      .use('*', async (c, next) =>
        admissionPlaceOf(c.req.method, c.req.path, false) === 'exempt'
          ? next()
          : addressCeiling(c, next)
      )
      // Past the instance's capacity a request waits its turn by its class, or
      // is answered busy at once: before any session read or statement, so a
      // refusal costs nothing. See ./middleware/request-admission.
      .use('*', admissionFor(honoApp, inputs, env, bodyDoor))
      // Every body that is no file is held to its size and shape before any route
      // parses it: the line asks this door, this link judges what the line lets by.
      .use('*', bodyDoor.link)
      // A starting server's first writes wait until its peers have heard it;
      // reads pass. See ./middleware/write-admission.
      .use('*', writeAdmissionMiddleware(Context.get(domainContext, ForeignWrites)))
      .use('*', dbQueryCountMiddleware())
      // The page timing box, beside the query-count box and for the same
      // reason: it must wrap the session lookup and the whole route so `total`
      // is the request's. Only a page answer to a signed-in caller is given the
      // header. See ./middleware/server-timing-header.
      .use('*', serverTimingMiddleware(Context.get(domainContext, ServerEnv).serverTiming))
      .use('*', catalogRequestCacheMiddleware())
      // Read replicas: which requests may read one, and the read-your-writes
      // marker a successful write is answered with. See ./middleware/replica-read-routing.
      .use('*', replicaReadRoutingMiddleware(env))
      // A read whose reader left, or which outlived its deadline, stops in the
      // database; a write already started never does. See ./middleware/statement-abandonment.
      .use('*', statementAbandonmentMiddleware(env))
  )
}
