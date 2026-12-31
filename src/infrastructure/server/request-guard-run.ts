/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One request under the listener's idle guard (`request-idle-guard.ts`): what
 * it is, what bounds it, and the small reads and writes every step of the guard
 * makes on it (who governs now, Bun's close, the body's floor). The guard's
 * steps (the timers, the cut, the race) live beside it in the guard.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'
import { MAX_SILENT_ANSWER_SECONDS } from '@/domain/models/process-env/server-lifecycle'
import {
  BACKSTOP_MARGIN_SECONDS,
  BUN_MAX_TIMEOUT_SECONDS,
  idleGuardTimings,
} from '@/infrastructure/server/request-idle-cut'
import {
  routeGoverns,
  type BodyState,
  type OwnedPhase,
  type RequestPhaseOwner,
} from '@/infrastructure/server/request-phase-owners'
import type { BusyPageSpeaker } from '@/domain/models/app/languages/busy-page-words-service'

/** The path a request names, without its query, which may carry a token. */
export const pathOf = (url: string): string =>
  parseUrl(url, 'http://localhost')?.pathname ?? url.split('?')[0] ?? url

/** The part of the live `Bun.Server` the guard needs: the per-request timeout. */
export interface BackstopServer {
  readonly timeout: (request: Request, seconds: number) => void
}

export const backstopServerOf = (server: unknown): BackstopServer | undefined => {
  const candidate = server as { readonly timeout?: unknown } | undefined
  return typeof candidate?.timeout === 'function' ? (server as BackstopServer) : undefined
}

/** What the guard reads and writes; the live clock, timer and sinks by default. */
export interface IdleGuardDeps {
  readonly now: () => number
  /** Run `fire` in `ms`, and return the function that cancels it. */
  readonly schedule: (fire: () => void, ms: number) => () => void
  readonly log: (line: string) => void
  readonly report: (request: Request, error: unknown) => void
}

/** The guard of one listener: its value, the live server, and the routes that own a phase. */
export interface IdleGuard {
  readonly guardSeconds: number
  readonly server: unknown
  readonly owner?: RequestPhaseOwner | undefined
  /**
   * How long after its arrival a request's body may still be arriving
   * (`API_TIMEOUT_MS`), on every route whose body phase the guard governs;
   * none when absent.
   */
  readonly bodyCeilingMs?: number | undefined
  /** How the busy page answered in the app's place picks its words; English when absent. */
  readonly speaker?: BusyPageSpeaker | undefined
}

/** How often, at most, a moving body re-arms Bun's backstop. */
export const BACKSTOP_REARM_MS = 1000

/** Bun's backstop at this point: past the route's own bound while it governs, past the guard's otherwise. */
const backstopSecondsAt = (
  guardSeconds: number,
  owned: OwnedPhase | undefined,
  body: BodyState
): number => {
  if (owned === undefined || !routeGoverns(owned, body)) {
    return idleGuardTimings(guardSeconds).backstopSeconds
  }
  const ownSeconds =
    owned.phase === 'body'
      ? owned.silenceSeconds
      : Math.ceil(Math.min(owned.deadlineMs, MAX_SILENT_ANSWER_SECONDS * 1000) / 1000)
  return Math.min(BUN_MAX_TIMEOUT_SECONDS, ownSeconds + BACKSTOP_MARGIN_SECONDS)
}

/** The slowest a request body may arrive and still count as arriving: 1 KiB a second. */
export const MIN_BODY_BYTES_PER_SECOND = 1024

/** Free a late answer's body: nobody will read it. */
export const discard = (late: unknown): void => {
  if (late instanceof Response && late.body !== null && !late.bodyUsed) {
    void late.body.cancel().catch(() => undefined)
  }
}

/** One guarded request: what it is, what bounds it, and the sinks it reports to. */
export interface GuardRun {
  readonly request: Request
  readonly path: string
  readonly guardSeconds: number
  readonly deadlineMs: number
  readonly owned: OwnedPhase | undefined
  readonly server: BackstopServer | undefined
  readonly signal: AbortSignal | undefined
  readonly cut: AbortController
  readonly startedAt: number
  /** The body ceiling of this request, when the guard governs its body phase. */
  readonly bodyCeilingMs: number | undefined
  /** How the busy page of a cut page load picks its words ({@link IdleGuard.speaker}). */
  readonly speaker: BusyPageSpeaker | undefined
  readonly deps: IdleGuardDeps
  /**
   * The one mutable cell of the run: where the body stands, when it last
   * moved, the pending timer, the abort listener, and the answer a cut resolves.
   */
  readonly state: {
    body: BodyState
    lastActivity: number
    /** Body bytes received since the last part that counted as activity. */
    credited: number
    /** Body bytes received in all. */
    bytes: number
    backstopAt: number
    backstopSeconds: number
    racing: boolean
    decided: boolean
    cancel: (() => void) | undefined
    cancelCeiling: (() => void) | undefined
    release: () => void
    onAbort: () => void
    answer: (cut: Response) => void
    pending: Promise<Response> | undefined
  }
}

/**
 * Whether the guard bounds the request at this point: never while the route
 * governs it, and never once its body has arrived in full, which its handler
 * answers however long it works.
 */
export const guardGoverns = (run: GuardRun): boolean =>
  !routeGoverns(run.owned, run.state.body) && run.state.body !== 'received'

export const armBackstopFor = (run: GuardRun, seconds: number): void => {
  run.state.backstopAt = run.deps.now()
  run.state.backstopSeconds = seconds
  run.server?.timeout(run.request, seconds)
}

export const armBackstop = (run: GuardRun): void =>
  armBackstopFor(run, backstopSecondsAt(run.guardSeconds, run.owned, run.state.body))

/**
 * The bytes a body must bring before a part counts as activity: 1 KiB per
 * second of the window that measures its silence, the stall limit while an
 * upload's body arrives and the guard otherwise. A trickle below it is
 * silence; a body that arrives in full always counts at its end.
 */
export const creditFloorBytes = (run: GuardRun): number =>
  MIN_BODY_BYTES_PER_SECOND *
  (run.owned?.phase === 'body' && run.state.body === 'arriving'
    ? run.owned.silenceSeconds
    : run.guardSeconds)

export const stopTimer = (run: GuardRun): void => {
  run.state.cancel?.()
  run.state.cancel = undefined
}
