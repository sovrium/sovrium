/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The routes that bound a phase of a request themselves, in the place of the
 * listener's idle guard (`request-idle-guard.ts`).
 *
 * Every request has two phases. In the BODY phase (arrival to the last body
 * byte) the guard holds every request alike: a minimum rate, and the whole body
 * within `API_TIMEOUT_MS` of arrival. In the WAIT phase (end of the body to the
 * handler's answer) the guard answers `503` after its silence, but only for a
 * request that sent no body or whose body did not end complete: a request
 * whose body arrived in full is answered by its handler however long it works
 * (within the `/api/*` deadline). A route owns a phase only by declaring it:
 * the two bucket upload routes own their body phase (a stall limit and a
 * ceiling of their own), and the routes of the route-deadline table own their
 * wait phase up to a deadline they answer themselves. Which routes those are is the HTTP layer's knowledge, and
 * infrastructure cannot import it, so the composition root declares it on the
 * Hono app it builds ({@link declareRequestPhaseOwner}) and the listener reads
 * it back off the app it serves.
 */

import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import { busyPageSpeakerOf } from '@/infrastructure/server/busy-page'
import type { BusyPageSpeaker } from '@/domain/models/app/languages/busy-page-words-service'

/** The phase of a request a route bounds itself, in the guard's place. */
export type OwnedPhase =
  /**
   * The arrival of the body: the route cuts a body that stops arriving for
   * `silenceSeconds`; once the whole body has arrived, the route's own ceiling
   * bounds the rest.
   */
  | { readonly phase: 'body'; readonly silenceSeconds: number }
  /**
   * The wait of a request sent without a body (or whose body did not end
   * complete): the route answers within `deadlineMs` (at most 251 s) and
   * answers its own `504` past it.
   */
  | { readonly phase: 'wait'; readonly deadlineMs: number }

/** The phase a route owns, by method and path, or `undefined` for every other route. */
export type RequestPhaseOwner = (method: string, path: string) => OwnedPhase | undefined

const phaseOwners = new WeakMap<object, RequestPhaseOwner>()

/** Declare on `app` the routes that own a phase; `app` is returned as is. */
export const declareRequestPhaseOwner = <A extends object>(app: A, owner: RequestPhaseOwner): A => {
  phaseOwners.set(app, owner)
  return app
}

/** The routes that own a phase on `app`, or `undefined` when it declared none. */
export const requestPhaseOwnerOf = (app: object): RequestPhaseOwner | undefined =>
  phaseOwners.get(app)

/**
 * Whether a request reaches a route that writes its body to storage or a spool
 * as it arrives, refusing it there (a cap, the quota): such a body takes its
 * turn on arrival rather than being read ahead of its turn
 * (`request-body-arrival.ts`), or a refusal would wait for the whole body.
 */
export type StreamedBodyRoute = (
  method: string,
  path: string,
  contentType: string | undefined
) => boolean

const streamedBodyRoutes = new WeakMap<object, StreamedBodyRoute>()

/** Declare on `app` the routes that stream their body; `app` is returned as is. */
export const declareStreamedBodyRoute = <A extends object>(app: A, route: StreamedBodyRoute): A => {
  streamedBodyRoutes.set(app, route)
  return app
}

/** The routes that stream their body on `app`, or `undefined` when it declared none. */
export const streamedBodyRouteOf = (app: object): StreamedBodyRoute | undefined =>
  streamedBodyRoutes.get(app)

/**
 * What a listener serving `app` bounds every request by: the routes that own a
 * phase, and the body ceiling, `API_TIMEOUT_MS`, read here for every request so
 * no route can forget it; and how the busy page it answers a page load with in
 * the app's place picks its words.
 */
export const listenerDeadlinesOf = (
  app: object
): {
  readonly owner: RequestPhaseOwner | undefined
  readonly bodyCeilingMs: number
  readonly speaker: BusyPageSpeaker | undefined
} => ({
  owner: requestPhaseOwnerOf(app),
  bodyCeilingMs: parsePositiveIntEnv(process.env['API_TIMEOUT_MS']) ?? 30_000,
  speaker: busyPageSpeakerOf(app),
})

/** What the guard hands the handler it runs. */
export interface GuardedHandoff {
  /** The request to serve, its body passed through the guard so it hears each part arrive. */
  readonly watch: (handed: Request) => Request
  /**
   * Aborted once the guard has answered in the handler's place. The request's
   * own signal is never aborted for it: the handler's work goes on to its end.
   */
  readonly cutSignal: AbortSignal
  /**
   * The `/api/*` deadline fell due: `true` when the guard answers the request
   * instead (its body had not ended when the deadline came, so the body ceiling
   * answers its `503` now if it has not already, or the guard had cut it
   * before), `false` when the deadline is the route's to answer. One fact, the
   * state of the body, decides it, whichever of the two timers ran first.
   */
  readonly claimApiDeadline: () => boolean
  /** When the request arrived (`Date.now()`): what the guard counts a silent request from. */
  readonly arrivedAt: number
}

/**
 * What the guard puts in the env of the app it runs: `idleCut`, its cut, read
 * by the upload routes (`upload-body.ts`), `claimApiDeadline`, asked by the
 * `/api/*` deadline (`request-guards.ts`), and `arrivedAt`, from which a page
 * counts its wait for its reads (`statement-abandonment.ts`).
 */
export const guardedAppEnvOf = (handoff: GuardedHandoff) => ({
  idleCut: handoff.cutSignal,
  claimApiDeadline: handoff.claimApiDeadline,
  arrivedAt: handoff.arrivedAt,
})

/**
 * Where a request's body stands: none watched, still arriving, received (it
 * ended complete with at least one byte), or over (it ended any other way:
 * empty, cancelled or broken).
 */
export type BodyState = 'none' | 'arriving' | 'received' | 'over'

/** Whether the route, not the guard, bounds the request at this point. */
export const routeGoverns = (owned: OwnedPhase | undefined, body: BodyState): boolean => {
  if (owned === undefined) return false
  return owned.phase === 'body' ? body === 'arriving' : body !== 'arriving'
}

/** The guard's cut in the env of a request it runs (`idleCut`), or `undefined` when none runs it. */
export const idleCutOf = (c: { readonly env: unknown }): AbortSignal | undefined => {
  const env = c.env as { readonly idleCut?: unknown } | undefined
  return env?.idleCut instanceof AbortSignal ? env.idleCut : undefined
}

/** When a request the guard runs arrived (`arrivedAt`), or `undefined` when none runs it. */
export const requestArrivedAtOf = (c: { readonly env: unknown }): number | undefined => {
  const env = c.env as { readonly arrivedAt?: unknown } | undefined
  return typeof env?.arrivedAt === 'number' ? env.arrivedAt : undefined
}
