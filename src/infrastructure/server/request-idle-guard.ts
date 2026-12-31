/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The listener's idle guard: the server's own deadline on a request, the
 * answer it gives in the handler's place, and the line it leaves.
 *
 * Bun closes the connection of a request that goes unanswered past its idle
 * timeout, and once it has nothing more can be written: the caller sees a reset
 * socket and a reverse proxy invents a `502`. So the server keeps a deadline of
 * its own at `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` (10 s unless widened), and when it
 * passes answers `503` with `Retry-After` and the API error envelope. Bun's own
 * timeout is pushed a few seconds past that deadline for the request, and stays
 * as the backstop for a process too busy to run the timer at all.
 *
 * The guard measures SILENCE, not duration. Its deadline counts from the last
 * part of the request's body the handler received, or from the request's
 * arrival when it has none (`request-body-watch.ts`): a body arriving steadily
 * is never cut, however long it takes, and a body that stops arriving is cut
 * like any other silence. One timer runs per request; a part arriving only
 * moves the time it counts from, and a timer that fires early schedules itself
 * again for what remains. Bun's backstop is re-armed as the body moves, so a
 * slow body is not closed under the guard either.
 *
 * The guard governs the wait after the body only of a request that sent no
 * body, or whose body did not end complete (empty, cancelled, broken). Once a
 * body has arrived in full, with at least one byte, the guard lets the request
 * go: its handler answers however long it works, bounded inside `/api/*` by the
 * API deadline. Bun's close is not armed again then either: a close armed after
 * the body has been read closes the request, while one armed during its arrival
 * no longer applies once it has ended.
 *
 * Every body is also held to a ceiling: it must have arrived in full within
 * `API_TIMEOUT_MS` of the request's arrival, on every route, enforced here so no
 * route can forget it. A route owns a phase only by declaring it
 * (`request-phase-owners.ts`): while an upload's body arrives, only its own
 * stall limit and ceiling apply, and a route of the route-deadline table owns
 * the wait of a request that arrived without a body, up to its own deadline.
 * The guard stays out of that phase, and Bun's backstop follows the route's
 * bound instead.
 *
 * The handler is not cancelled: the work it started (an automation run) goes
 * on, and its own answer is discarded when it comes. A route whose late work
 * must not happen once the caller was answered reads the cut signal the
 * listener hands it ({@link GuardedHandoff}). Each cut leaves one warning and one telemetry report,
 * whichever of the deadline and Bun's close the event loop reaches first.
 *
 * The `503` body is built beside the guard (`request-idle-cut.ts`), not by the
 * API's `sanitizeError`: the listener sits below the HTTP layer (infrastructure cannot import presentation), and the
 * body is a fixed sentence that carries nothing of the handler or its error, so
 * there is nothing to sanitise. Its shape is the API error envelope, as the
 * degraded listener's is; a page load gets the admission line's busy page.
 */

import { logError, logWarning } from '@/infrastructure/logging/logger'
import { reportRequestFailure } from '@/infrastructure/logging/request-failure-report'
import { watchRequestBody, type BodyEnd } from '@/infrastructure/server/request-body-watch'
import {
  armBackstop,
  armBackstopFor,
  backstopServerOf,
  BACKSTOP_REARM_MS,
  creditFloorBytes,
  discard,
  guardGoverns,
  pathOf,
  stopTimer,
  type GuardRun,
  type IdleGuard,
  type IdleGuardDeps,
} from '@/infrastructure/server/request-guard-run'
import {
  idleCutError,
  idleCutMessage,
  idleCutResponse,
  idleGuardTimings,
} from '@/infrastructure/server/request-idle-cut'
import { recordRebuiltRequest } from '@/infrastructure/server/request-originals'
import type { GuardedHandoff } from '@/infrastructure/server/request-phase-owners'

export type { IdleGuard, IdleGuardDeps } from '@/infrastructure/server/request-guard-run'

/**
 * Run one of the guard's timers. Nothing a timer's callback fails with goes
 * further than this: it is logged with its cause, and the request is still
 * closed by Bun's backstop.
 */
const runTimer = (fire: () => void): void => {
  try {
    fire()
  } catch (cause) {
    logError('[server] the idle guard failed while cutting a request', cause)
  }
}

const liveDeps: IdleGuardDeps = {
  now: Date.now,
  schedule: (fire, ms) => {
    const timer = setTimeout(() => runTimer(fire), ms)
    return () => clearTimeout(timer)
  },
  log: logWarning,
  report: (request, error) => reportRequestFailure(request, error),
}

/**
 * Settle the run once; `false` when it was already settled. A decided request
 * lets go: its body is no longer read, nothing re-arms Bun's close, and when
 * its body was still arriving, a close a route had pushed back for its own
 * bound returns to the guard's, so a caller still trickling a body it was
 * answered over cannot hold the connection. A request whose body had arrived
 * keeps the close its route set for its answer (a stream that outlives the
 * guard). A request whose socket closed has no close left to arm.
 */
const decide = (run: GuardRun, how: 'settled' | 'closed' = 'settled'): boolean => {
  if (run.state.decided) return false
  run.state.decided = true
  const arriving = run.state.body === 'arriving'
  stopTimer(run)
  run.state.cancelCeiling?.()
  run.state.release()
  run.signal?.removeEventListener('abort', run.state.onAbort)
  const own = idleGuardTimings(run.guardSeconds).backstopSeconds
  if (how === 'settled' && arriving && run.state.backstopSeconds !== own) armBackstopFor(run, own)
  return true
}

/**
 * The `503` a cut answers. An answer that cannot be built is logged with its
 * cause, and the request is answered a plain `503` that closes the connection
 * instead.
 */
const cutAnswerOf = (run: GuardRun): Response => {
  try {
    return idleCutResponse(run.guardSeconds, run.request, run.speaker)
  } catch (cause) {
    logError('[server] the idle guard could not build its answer; answered a plain 503', cause)
    return new Response('Service Unavailable', {
      status: 503,
      headers: {
        'Retry-After': String(idleGuardTimings(run.guardSeconds).retryAfterSeconds),
        'Content-Type': 'text/plain; charset=UTF-8',
        Connection: 'close',
      },
    })
  }
}

/**
 * The guard answers in the handler's place: one line, one report, the `503`.
 * `bodyCeilingMs` is set when the body ceiling fired rather than the guard.
 */
const cutRun = (run: GuardRun, answered: number | undefined, bodyCeilingMs?: number): void => {
  if (!decide(run)) return
  const { request, path, guardSeconds, deps } = run
  const elapsedMs = deps.now() - run.startedAt
  const { method } = request
  deps.log(idleCutMessage({ method, path, elapsedMs, guardSeconds, answered, bodyCeilingMs }))
  deps.report(request, idleCutError(method, path, guardSeconds, bodyCeilingMs))
  run.cut.abort()
  run.state.answer(cutAnswerOf(run))
  void run.state.pending?.then(discard, () => undefined)
}

/** Arm the timer for the silence left, unless one is pending or the route governs. */
const schedule = (run: GuardRun): void => {
  const { state } = run
  if (state.decided || !state.racing || state.cancel !== undefined || !guardGoverns(run)) return
  const left = Math.max(0, state.lastActivity + run.deadlineMs - run.deps.now())
  state.cancel = run.deps.schedule(() => fire(run), left)
}

/**
 * The timer fired. A body that moved meanwhile has left silence still to run:
 * the timer schedules itself again for what remains, rather than being cleared
 * and set on every part.
 */
const fire = (run: GuardRun): void => {
  run.state.cancel = undefined
  if (run.state.decided || !guardGoverns(run)) return
  if (run.deps.now() - run.state.lastActivity < run.deadlineMs) schedule(run)
  else cutRun(run, 503)
}

/**
 * The socket closed. Before the deadline it is the caller hanging up, not a
 * cut; past it, Bun's backstop beat a timer the loop could not run in time.
 */
const closed = (run: GuardRun): void => {
  if (guardGoverns(run) && run.deps.now() - run.state.lastActivity >= run.deadlineMs) {
    cutRun(run, undefined)
  } else decide(run, 'closed')
}

/**
 * What the watched body tells the run: parts that together bring the floor
 * move the silence (and Bun's close, at most once a second), the end hands it
 * on. A body that ended complete with bytes is received: the guard lets it go,
 * and Bun's close is armed again only for a route that owns its wait. Any other
 * end is over, and the guard governs the wait. A decided request hears nothing
 * more.
 */
const bodyWatcherOf = (run: GuardRun) => ({
  part: (bytes: number): void => {
    if (run.state.decided) return
    run.state.bytes += bytes
    run.state.credited += bytes
    if (run.state.credited < creditFloorBytes(run)) return
    run.state.credited = 0
    run.state.lastActivity = run.deps.now()
    if (run.state.lastActivity - run.state.backstopAt >= BACKSTOP_REARM_MS) armBackstop(run)
  },
  ended: (how: BodyEnd): void => {
    if (run.state.decided) return
    if (how === 'complete') run.state.lastActivity = run.deps.now()
    run.state.credited = 0
    if (how === 'complete' && run.state.bytes > 0) {
      run.state.body = 'received'
      if (run.owned?.phase === 'wait') armBackstop(run)
      stopTimer(run)
      return
    }
    run.state.body = 'over'
    armBackstop(run)
    if (guardGoverns(run)) schedule(run)
    else stopTimer(run)
  },
})

const startGuardRun = (request: Request, guard: IdleGuard, deps: IdleGuardDeps): GuardRun => {
  const path = pathOf(request.url)
  const startedAt = deps.now()
  const owned = guard.owner?.(request.method, path)
  const run: GuardRun = {
    request,
    path,
    guardSeconds: guard.guardSeconds,
    deadlineMs: idleGuardTimings(guard.guardSeconds).deadlineMs,
    owned,
    server: backstopServerOf(guard.server),
    signal: request.signal as AbortSignal | undefined,
    cut: new AbortController(),
    startedAt,
    bodyCeilingMs: owned?.phase === 'body' ? undefined : guard.bodyCeilingMs,
    speaker: guard.speaker,
    deps,
    state: {
      body: 'none',
      lastActivity: startedAt,
      credited: 0,
      bytes: 0,
      backstopAt: startedAt,
      backstopSeconds: 0,
      racing: false,
      decided: false,
      cancel: undefined,
      cancelCeiling: undefined,
      release: () => undefined,
      onAbort: () => closed(run),
      answer: () => undefined,
      pending: undefined,
    },
  }
  armBackstop(run)
  return run
}

/**
 * Every body the guard holds must have arrived in full within its ceiling
 * (`API_TIMEOUT_MS`) of the request's arrival, however steadily it comes, on
 * every route: only a route that owns its body phase (an upload) is spared.
 * Once the body has ended the ceiling stands down.
 */
const scheduleBodyCeiling = (run: GuardRun): void => {
  if (run.bodyCeilingMs === undefined || run.state.body !== 'arriving') return
  const left = Math.max(0, run.startedAt + run.bodyCeilingMs - run.deps.now())
  run.state.cancelCeiling = run.deps.schedule(() => {
    run.state.cancelCeiling = undefined
    if (!run.state.decided && run.state.body === 'arriving') cutRun(run, 503, run.bodyCeilingMs)
  }, left)
}

/**
 * The `/api/*` deadline fell due. It counts the same `API_TIMEOUT_MS` as the
 * body ceiling, so the two are due together, and which status answers must not
 * hang on which timer runs first: the body's state decides. A body still
 * arriving is the ceiling's to answer (`503`), now if its own timer has not run
 * yet; a request the guard already cut is answered. Anything else (a body that
 * ended, none at all, an upload that owns its body) is the route's `504`.
 */
const claimApiDeadline = (run: GuardRun): boolean => {
  if (run.cut.signal.aborted) return true
  if (run.state.decided || run.bodyCeilingMs === undefined) return false
  if (run.state.body !== 'arriving') return false
  cutRun(run, 503, run.bodyCeilingMs)
  return true
}

/** What the handler is handed: its request, watched, and the run's cut signal. */
const handoffOf = (run: GuardRun): GuardedHandoff => {
  const watcher = bodyWatcherOf(run)
  return {
    watch: (handed) => {
      const watched = watchRequestBody(handed, watcher)
      recordRebuiltRequest(watched.request, handed)
      if (watched.request !== handed && run.state.body === 'none') {
        run.state.body = 'arriving'
        run.state.release = watched.release
        armBackstop(run)
        scheduleBodyCeiling(run)
      }
      return watched.request
    },
    cutSignal: run.cut.signal,
    claimApiDeadline: () => claimApiDeadline(run),
    arrivedAt: run.startedAt,
  }
}

/**
 * Race the handler's pending answer against the guard. Exactly one of three
 * things decides the request, whichever the event loop reaches first: the
 * handler's answer (no cut), the deadline (a `503`), or the socket closing.
 */
const raceRun = (run: GuardRun, pending: Promise<Response>): Promise<Response> => {
  run.state.pending = pending
  run.state.racing = true
  const cutAnswer = new Promise<Response>((resolve) => {
    run.state.answer = resolve
  })
  void pending.then(
    () => decide(run),
    () => decide(run)
  )
  schedule(run)
  if (run.signal?.aborted === true) closed(run)
  else run.signal?.addEventListener('abort', run.state.onAbort, { once: true })
  return Promise.race([pending, cutAnswer])
}

/**
 * Run a request's handler under the idle guard. Bun's own timeout for the
 * request is moved past the deadline first, so the server's answer always has
 * the chance to be written; an answer produced synchronously is returned as is.
 */
export const withIdleGuard = (
  request: Request,
  guard: IdleGuard,
  handle: (handoff: GuardedHandoff) => Response | Promise<Response>,
  deps: IdleGuardDeps = liveDeps
): Response | Promise<Response> => {
  const run = startGuardRun(request, guard, deps)
  const result = handle(handoffOf(run))
  if (result instanceof Promise) return raceRun(run, result)
  // Answered at once: the body ceiling armed for it has nothing left to bound.
  run.state.cancelCeiling?.()
  return result
}
