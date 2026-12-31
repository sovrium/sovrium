/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Duration, Effect, Ref, Semaphore } from 'effect'
import {
  REFINEMENT_MAX_CONCURRENT,
  resolveRefinementBudget,
  type RefinementBudget,
} from '@/domain/models/process-env/ai/ai-refinement-caps'
import { logInfo } from '@/infrastructure/logging/logger'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'

/**
 * The pace AI-field refinements reach the provider at, per app, on one server
 * (the `RefinementPacing` port; its state lives in `ServerState`).
 *
 * Both engines funnel through the one refinement worker: the PostgreSQL NOTIFY
 * listener runs one per notification, SQLite one per written row in the
 * server's tracked background. Neither waits for the previous one, so a bulk
 * write of a thousand rows would open a thousand provider calls at once. The
 * worker now takes a permit here first: a bounded number in flight, and on a
 * metered provider a bounded number started per window, of which the rows one
 * signed-in person wrote take at most their share. Over any bound the
 * refinement waits; it is never dropped, and the row keeps its baseline value
 * (and a `pending` status) until its turn comes.
 */

interface WindowState {
  /** Start times inside the current window, oldest first. */
  readonly starts: ReadonlyArray<number>
  /** Whether this budget is already waiting, so the log line is written once. */
  readonly throttled: boolean
}

/** Window states, one per budget: the app's (`appId`) and each requester's share. */
type Windows = Ref.Ref<ReadonlyMap<string, WindowState>>

/** The window key of one requester's share inside an app. */
const requesterKey = (appId: string, requesterId: string): string =>
  `${appId}\u0000requester\u0000${requesterId}`

/** One budget's window: `limit` starts per `windowMs`. */
interface SlotBudget {
  readonly key: string
  readonly limit: number
  readonly windowMs: number
}

/** Take a window slot of the `key` budget now, or answer how many milliseconds to wait for one. */
const takeSlot = (
  windows: Windows,
  budget: SlotBudget,
  nowMs: number
): Effect.Effect<{ readonly waitMs: number; readonly announce: boolean }> =>
  Ref.modify(windows, (all) => {
    const { key, limit, windowMs } = budget
    const previous = all.get(key) ?? { starts: [], throttled: false }
    const starts = previous.starts.filter((start) => start > nowMs - windowMs)
    const room = starts.length < limit
    const next: WindowState = room
      ? { starts: [...starts, nowMs], throttled: false }
      : { starts, throttled: true }
    const waitMs = room ? 0 : Math.max(1, (starts[0] ?? nowMs) + windowMs - nowMs)
    // A budget idle for a whole window is forgotten, so the map holds the
    // requesters writing now rather than every one who ever wrote.
    const live = [...all].filter(
      ([other, state]) => other !== key && state.starts.some((start) => start > nowMs - windowMs)
    )
    return [{ waitMs, announce: !room && !previous.throttled }, new Map([...live, [key, next]])]
  })

/**
 * Wait for a slot of the `key` budget: `limit` starts per window. The first
 * refinement that finds the window full writes `announce` once.
 */
const awaitSlot = (
  windows: Windows,
  budget: { readonly key: string; readonly limit: number; readonly windowSeconds: number },
  announce: () => void
): Effect.Effect<void> => {
  const slotBudget: SlotBudget = { ...budget, windowMs: budget.windowSeconds * 1000 }
  const attempt: Effect.Effect<void> = Effect.gen(function* () {
    const slot = yield* takeSlot(windows, slotBudget, yield* Clock.currentTimeMillis)
    if (slot.waitMs === 0) return
    if (slot.announce) yield* Effect.sync(announce)
    yield* Effect.sleep(Duration.millis(slot.waitMs))
    yield* Effect.suspend(() => attempt)
  })
  return attempt
}

/** The app's window slot (metered providers only). */
const awaitWindowSlot = (
  windows: Windows,
  appId: string,
  budget: RefinementBudget
): Effect.Effect<void> => {
  const { limit } = budget
  if (limit === undefined) return Effect.void
  return awaitSlot(windows, { key: appId, limit, windowSeconds: budget.windowSeconds }, () =>
    logInfo(
      `[ai-compute] ${limit} refinements started in the last ${budget.windowSeconds}s: the rest are queued until the window allows them`,
      { appId }
    )
  )
}

/**
 * The requester's window slot: her share of the app's budget (metered
 * providers only). Logged once per requester and window, by user id, never by
 * email.
 */
const awaitRequesterSlot = (
  windows: Windows,
  appId: string,
  requesterId: string | undefined,
  budget: RefinementBudget
): Effect.Effect<void> => {
  const { requesterLimit } = budget
  if (requesterLimit === undefined || requesterId === undefined) return Effect.void
  const key = requesterKey(appId, requesterId)
  return awaitSlot(
    windows,
    { key, limit: requesterLimit, windowSeconds: budget.windowSeconds },
    () =>
      logInfo(
        `[ai-compute] the writes of user ${requesterId} started ${requesterLimit} refinements in the last ${budget.windowSeconds}s, their share: the rest of theirs are queued until the window allows them`,
        { appId, userId: requesterId }
      )
  )
}

/**
 * A fresh pacing, as a server starts with: its in-flight permits and its
 * windows, per app. Each provider call runs within its requester's share and
 * the app's pace.
 *
 * The requester's window slot comes FIRST, before any of the app's in-flight
 * permits: a refinement waiting for its writer's window holds no permit, so
 * one person's queue never occupies the permits another person's refinements
 * need. Then one of the in-flight permits, then the app's window slot (metered
 * providers only). The app's slot is taken by a call about to start, never by
 * one still queued for a permit, so the window counts the provider calls
 * actually started. A refinement with no requester (a write no person made)
 * counts against the app's budget only.
 */
export const makeRefinementPacing = (): RefinementPacing['Service'] => {
  const semaphores = new Map<string, Semaphore.Semaphore>()
  const windows: Windows = Ref.makeUnsafe<ReadonlyMap<string, WindowState>>(new Map())
  const semaphoreOf = (appId: string): Semaphore.Semaphore =>
    semaphores.getOrInsertComputed(appId, () => Semaphore.makeUnsafe(REFINEMENT_MAX_CONCURRENT))
  return {
    pace: (appId, env, call, options = {}) => {
      const budget = resolveRefinementBudget(env)
      return awaitRequesterSlot(windows, appId, options.requesterId, budget).pipe(
        Effect.andThen(
          semaphoreOf(appId).withPermits(1)(
            awaitWindowSlot(windows, appId, budget).pipe(Effect.andThen(call))
          )
        ),
        Effect.withSpan('ai-compute.with-refinement-pace')
      )
    },
  }
}
