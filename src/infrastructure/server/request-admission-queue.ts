/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One instance's bounded admission: how many requests are at work, who waits
 * for a turn, and who is answered busy at once.
 *
 * - Below `maxActive` requests at work, a request is admitted at once. A turn
 *   is not a database connection: the database is bounded on its own (one
 *   request pool on PostgreSQL, the readers on SQLite), which serves its
 *   statements in the order they arrive (`drizzle/db-bun.ts`).
 * - Else, below `maxQueued` waiting, it waits its turn. A turn goes to the
 *   waiting request of the highest class, the first arrived among equals.
 * - Else the queue is full. The lowest waiting request that ranks below the
 *   newcomer gives it its place and is answered busy; a write takes the place
 *   of the lowest waiting READ whatever its class, and a waiting write is
 *   never answered busy to let another request in. With nothing to give way,
 *   the newcomer is answered busy at once.
 *
 * **Refused early.** A request that may be refused early (a page load or a
 * body-less read, never a write nor an automation call) is answered busy as
 * soon as the line cannot reach it before its own wait runs out: when the
 * turns it needs (the waiters served before it, plus its own) cannot be given
 * back, at the line's service rate, before its deadline. Judged on arrival,
 * and again for the waiters in line (the lowest class and the last arrived
 * first) whenever a turn is given back and every {@link REJUDGE_MS} while the
 * line is full. The service rate is the turns given back per second over the
 * last {@link RATE_WINDOW_MS} the instance was full: time with a free turn does
 * not count, and a line that stops moving gives no turn back. Nobody is
 * refused early before {@link MIN_TURNS_FOR_RATE} turns have been given back
 * while full: a server that has just started serves, or refuses once its line
 * is full.
 *
 * A waiting request whose reader leaves is dropped; one that waited its whole
 * deadline is answered busy. Nothing here reads a session or the database: a
 * refusal costs a few comparisons.
 *
 * The state is mutable on purpose and belongs to ONE server: it lives in that
 * server's `ServerState` (`server-state.ts`), never in this module.
 */

import { ADMISSION_CLASSES, type AdmissionClass } from './admission-classes'
import type { RequestAdmissionBounds } from '@/domain/models/process-env/request-admission'

/** The fewest seconds a busy answer asks the reader to wait. */
export const MIN_RETRY_AFTER_SECONDS = 5

/** The most seconds a busy answer asks the reader to wait. */
export const MAX_RETRY_AFTER_SECONDS = 60

/** The full time the service rate is measured over. */
export const RATE_WINDOW_MS = 5000

/** The turns given back while full before anyone may be refused early. */
export const MIN_TURNS_FOR_RATE = 8

/** How often the waiters are judged again while the line is full. */
export const REJUDGE_MS = 250

/** What a request is, for the queue. */
export interface AdmissionRequest {
  readonly place: AdmissionClass
  /** A request that may change something: never answered busy to let another in. */
  readonly write: boolean
  /** A page load or a body-less read: answered busy as soon as the line cannot reach it. */
  readonly early?: boolean
}

/** How a request's wait ended. */
export type AdmissionOutcome =
  | { readonly _tag: 'admitted'; readonly queuedMs: number; readonly leave: () => void }
  | { readonly _tag: 'busy'; readonly retryAfterSeconds: number }
  | { readonly _tag: 'gone' }

/** The figures the metrics read: at work, waiting per class, refused per class since start. */
export interface AdmissionFigures {
  readonly active: number
  readonly queued: Readonly<Record<AdmissionClass, number>>
  /** Every refusal, the early ones included. */
  readonly refused: Readonly<Record<AdmissionClass, number>>
  /** The refusals answered before the request's wait ran out, because the line could not reach it. */
  readonly refusedEarly: Readonly<Record<AdmissionClass, number>>
}

/** One server's admission. */
export interface RequestAdmissionQueue {
  readonly bounds: RequestAdmissionBounds
  /**
   * Admit `request`, make it wait, or answer it busy. `gone` aborts its wait
   * when its reader leaves; `maxWaitMs` bounds the wait.
   */
  readonly enter: (
    request: AdmissionRequest,
    options: { readonly gone?: AbortSignal; readonly maxWaitMs: number }
  ) => Promise<AdmissionOutcome>
  /** Answer `request` busy at once, counted: what it waits for is held whatever its turn. */
  readonly refuse: (request: AdmissionRequest) => Extract<AdmissionOutcome, { _tag: 'busy' }>
  readonly figures: () => AdmissionFigures
}

/** The queue's clock and timers, injected in tests so no real timer runs there. */
export interface AdmissionClock {
  /** Milliseconds, monotonic. */
  readonly now: () => number
  /** Call `act` after `ms`; the function answered cancels it. */
  readonly after: (ms: number, act: () => void) => () => void
}

const realClock: AdmissionClock = {
  now: () => performance.now(),
  after: (ms, act) => {
    const timer = setTimeout(act, ms)
    return () => clearTimeout(timer)
  },
}

interface Waiter extends AdmissionRequest {
  readonly arrivedAt: number
  readonly deadline: number
  readonly settle: (outcome: AdmissionOutcome) => void
}

const rankOf = (place: AdmissionClass): number => ADMISSION_CLASSES.indexOf(place)

const perClass = (count: (place: AdmissionClass) => number): Record<AdmissionClass, number> =>
  Object.fromEntries(ADMISSION_CLASSES.map((place) => [place, count(place)])) as Record<
    AdmissionClass,
    number
  >

/** Whether `a` is served before `b`: a higher class, else the first arrived. */
const servedBefore = (a: Waiter, b: { place: AdmissionClass; arrivedAt: number }): boolean => {
  const higher = rankOf(b.place) - rankOf(a.place)
  return higher > 0 || (higher === 0 && a.arrivedAt < b.arrivedAt)
}

/**
 * The waiting request that gives its place to `newcomer`, if any: never a
 * write; a read ranking below the newcomer, or any read when the newcomer
 * writes. The lowest class first, the last arrived among equals.
 */
const victimFor = (waiting: readonly Waiter[], newcomer: AdmissionRequest): Waiter | undefined =>
  waiting
    .filter(
      (waiter) => !waiter.write && (newcomer.write || rankOf(waiter.place) > rankOf(newcomer.place))
    )
    .reduce<Waiter | undefined>((lowest, waiter) => {
      if (lowest === undefined) return waiter
      const lower = rankOf(waiter.place) - rankOf(lowest.place)
      return lower > 0 || (lower === 0 && waiter.arrivedAt >= lowest.arrivedAt) ? waiter : lowest
    }, undefined)

/** The waiting request whose turn comes next: the highest class, the first arrived among equals. */
const nextInLine = (waiting: readonly Waiter[]): Waiter | undefined =>
  waiting.reduce<Waiter | undefined>(
    (best, waiter) => (best === undefined || servedBefore(waiter, best) ? waiter : best),
    undefined
  )

/** One server's admission, as it stands. */
interface QueueState {
  readonly bounds: RequestAdmissionBounds
  readonly clock: AdmissionClock
  active: number
  waiting: readonly Waiter[]
  /** The mean time a request is at work, in milliseconds, smoothed. */
  meanWorkMs: number
  refused: Record<AdmissionClass, number>
  refusedEarly: Record<AdmissionClass, number>
  /** Full time before the current full stretch, and when that stretch began. */
  fullMsBefore: number
  fullSince: number | undefined
  /** The full time of each turn given back while full, within the rate window. */
  givenBack: readonly number[]
  /** The turns given back while full since the server started. */
  givenBackTotal: number
  /** Stops the next judgement of the waiters, when one is due. */
  stopJudging: (() => void) | undefined
}

/** How long the instance has been full, in all, up to now. */
const fullTime = (state: QueueState, now: number): number =>
  state.fullMsBefore + (state.fullSince === undefined ? 0 : now - state.fullSince)

/** Note whether every turn is taken now: a full stretch begins or ends. */
const noteFullness = (state: QueueState, now: number): void => {
  const full = state.active >= state.bounds.maxActive
  if (full && state.fullSince === undefined) state.fullSince = now
  if (!full && state.fullSince !== undefined) {
    state.fullMsBefore += now - state.fullSince
    state.fullSince = undefined
  }
}

/**
 * The turns given back per second over the last {@link RATE_WINDOW_MS} of full
 * time; `undefined` before {@link MIN_TURNS_FOR_RATE} turns were given back
 * while full, when nobody is refused early.
 */
export const serviceRate = (
  givenBack: readonly number[],
  givenBackTotal: number,
  fullMs: number
): number | undefined => {
  if (givenBackTotal < MIN_TURNS_FOR_RATE || fullMs <= 0) return undefined
  const recent = givenBack.filter((at) => at > fullMs - RATE_WINDOW_MS).length
  return recent / (Math.min(RATE_WINDOW_MS, fullMs) / 1000)
}

/** Whether `needed` turns cannot be given back at `rate` within `remainingMs`. */
export const outOfReach = (needed: number, rate: number, remainingMs: number): boolean =>
  rate <= 0 || (needed / rate) * 1000 > remainingMs

/** The engine's estimate of when a turn frees, in whole seconds within the bounds. */
const retryAfterSeconds = (state: QueueState): number => {
  const turnsAhead = (state.waiting.length + 1) / state.bounds.maxActive
  const seconds = Math.ceil((state.meanWorkMs * turnsAhead) / 1000)
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(MIN_RETRY_AFTER_SECONDS, seconds))
}

/** Answer a request of `place` busy, counting it, and apart when it is refused `early`. */
const refuse = (
  state: QueueState,
  place: AdmissionClass,
  early = false
): Extract<AdmissionOutcome, { _tag: 'busy' }> => {
  state.refused = { ...state.refused, [place]: state.refused[place] + 1 }
  if (early) state.refusedEarly = { ...state.refusedEarly, [place]: state.refusedEarly[place] + 1 }
  return { _tag: 'busy', retryAfterSeconds: retryAfterSeconds(state) }
}

/** Take `waiter` out of the line; `false` when it had already left it. */
const withdraw = (state: QueueState, waiter: Waiter): boolean => {
  const before = state.waiting.length
  state.waiting = state.waiting.filter((candidate) => candidate !== waiter)
  return state.waiting.length < before
}

/**
 * Whether `request`, standing behind `ahead` waiters and due at `deadline`,
 * is out of the line's reach now: refusable early, the rate known, the line
 * full, and its turns not given back in time.
 */
const unreachable = (
  state: QueueState,
  request: AdmissionRequest,
  ahead: number,
  deadline: number
): boolean => {
  if (request.early !== true || request.write || state.fullSince === undefined) return false
  const now = state.clock.now()
  const rate = serviceRate(state.givenBack, state.givenBackTotal, fullTime(state, now))
  return rate !== undefined && outOfReach(ahead + 1, rate, deadline - now)
}

/**
 * Judge the waiters again, the lowest class and the last arrived first:
 * answer busy each the line can no longer reach. Then plan the next judgement
 * while the line is full and someone may still be refused early.
 */
function judge(state: QueueState): void {
  state.stopJudging?.()
  state.stopJudging = undefined
  if (state.givenBackTotal < MIN_TURNS_FOR_RATE || state.fullSince === undefined) return
  // Best first: a waiter's index is the count served before it, which refusing one
  // behind it does not change.
  const inOrder = state.waiting.toSorted((a, b) => (servedBefore(a, b) ? -1 : 1))
  inOrder.reduceRight<void>((_, waiter, ahead) => {
    if (unreachable(state, waiter, ahead, waiter.deadline) && withdraw(state, waiter)) {
      waiter.settle(refuse(state, waiter.place, true))
    }
  }, undefined)
  planJudging(state)
}

/** Judge the waiters again in {@link REJUDGE_MS} while the line is full and one may be refused early. */
function planJudging(state: QueueState): void {
  if (state.stopJudging !== undefined || state.fullSince === undefined) return
  if (!state.waiting.some((waiter) => waiter.early === true && !waiter.write)) return
  state.stopJudging = state.clock.after(REJUDGE_MS, () => {
    state.stopJudging = undefined
    judge(state)
  })
}

/** Give `request`, arrived at `arrivedAt`, its turn; its `leave` hands the turn on. */
const admit = (state: QueueState, arrivedAt: number): AdmissionOutcome => {
  state.active += 1
  const startedAt = state.clock.now()
  noteFullness(state, startedAt)
  const left = { done: false }
  return {
    _tag: 'admitted',
    queuedMs: startedAt - arrivedAt,
    leave: () => {
      if (left.done) return
      left.done = true
      const now = state.clock.now()
      if (state.fullSince !== undefined) {
        const at = fullTime(state, now)
        state.givenBack = [...state.givenBack.filter((t) => t > at - RATE_WINDOW_MS), at]
        state.givenBackTotal += 1
      }
      state.active -= 1
      noteFullness(state, now)
      state.meanWorkMs = state.meanWorkMs * 0.8 + (now - startedAt) * 0.2
      const next = nextInLine(state.waiting)
      if (next !== undefined && withdraw(state, next)) next.settle(admit(state, next.arrivedAt))
      judge(state)
    },
  }
}

/** Put `request` in line until its turn, its reader leaving, or its longest wait. */
const wait = (
  state: QueueState,
  request: AdmissionRequest,
  arrivedAt: number,
  { gone, maxWaitMs }: { readonly gone?: AbortSignal; readonly maxWaitMs: number }
): Promise<AdmissionOutcome> =>
  new Promise<AdmissionOutcome>((resolve) => {
    const ends: { cancel?: () => void } = {}
    const onGone = (): void => {
      if (withdraw(state, waiter)) waiter.settle({ _tag: 'gone' })
    }
    const waiter: Waiter = {
      ...request,
      arrivedAt,
      deadline: arrivedAt + maxWaitMs,
      settle: (outcome) => {
        ends.cancel?.()
        gone?.removeEventListener('abort', onGone)
        resolve(outcome)
      },
    }
    state.waiting = [...state.waiting, waiter]
    ends.cancel = state.clock.after(maxWaitMs, () => {
      if (withdraw(state, waiter)) waiter.settle(refuse(state, waiter.place))
    })
    if (gone?.aborted === true) onGone()
    else gone?.addEventListener('abort', onGone, { once: true })
    planJudging(state)
  })

/** Build one server's admission with `bounds`, on `clock`. */
export const makeRequestAdmissionQueue = (
  bounds: RequestAdmissionBounds,
  clock: AdmissionClock = realClock
): RequestAdmissionQueue => {
  const state: QueueState = {
    bounds,
    clock,
    active: 0,
    waiting: [],
    meanWorkMs: 0,
    refused: perClass(() => 0),
    refusedEarly: perClass(() => 0),
    fullMsBefore: 0,
    fullSince: undefined,
    givenBack: [],
    givenBackTotal: 0,
    stopJudging: undefined,
  }
  return {
    bounds,
    enter: (request, options) => {
      const arrivedAt = clock.now()
      if (state.active < bounds.maxActive && state.waiting.length === 0) {
        return Promise.resolve(admit(state, arrivedAt))
      }
      // Out of the line's reach on arrival: answered at once rather than at the end of its wait.
      const ahead = state.waiting.filter((waiter) =>
        servedBefore(waiter, { place: request.place, arrivedAt })
      ).length
      if (unreachable(state, request, ahead, arrivedAt + options.maxWaitMs)) {
        return Promise.resolve(refuse(state, request.place, true))
      }
      const full = state.waiting.length >= bounds.maxQueued
      const victim = full ? victimFor(state.waiting, request) : undefined
      if (full && victim === undefined) return Promise.resolve(refuse(state, request.place))
      if (victim !== undefined && withdraw(state, victim)) {
        victim.settle(refuse(state, victim.place))
      }
      return wait(state, request, arrivedAt, options)
    },
    refuse: (request) => refuse(state, request.place),
    figures: () => ({
      active: state.active,
      queued: perClass((place) => state.waiting.filter((waiter) => waiter.place === place).length),
      refused: { ...state.refused },
      refusedEarly: { ...state.refusedEarly },
    }),
  }
}
