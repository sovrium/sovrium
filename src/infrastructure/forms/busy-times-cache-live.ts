/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Deferred, Effect, Layer, type Scope } from 'effect'
import {
  BusyTimesCache,
  type BusyCopyRequest,
  type BusyLookup,
} from '@/application/ports/services/busy-times-cache'
import {
  busyFailureLine,
  busyReadLine,
  type BusyConsequence,
  type BusySourceRead,
} from '@/domain/models/app/forms/form-appointment-busy-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { BusyInterval } from '@/domain/kernel/format/icalendar-busy'

/** A copy older than this is dropped: its source is unavailable until it is read again. */
export const BUSY_COPY_MAX_AGE_MS = 24 * 60 * 60_000

/**
 * A booking or a move whose fresh read failed books on the kept copy only
 * while it is younger than this: browsing on an older copy is a display,
 * booking on one is a promise.
 */
export const BUSY_CONFIRM_COPY_MAX_AGE_MS = 60 * 60_000

/** After a failed read its source is not asked again for this long, whatever the traffic. */
export const BUSY_FAILURE_PAUSE_MS = 60_000

/** A read a confirmation started is reused by the next confirmation for this long. */
export const BUSY_CONFIRM_REUSE_MS = 10_000

/** At most one log line per source per this long while the cause stays the same. */
export const BUSY_LOG_EVERY_MS = 10 * 60_000

interface Copy {
  readonly intervals: readonly BusyInterval[]
  readonly readAt: number
}

/** One source's state. Mutated in place, from synchronous steps only: one fiber at a time. */
interface Entry {
  copy: Copy | undefined
  failedAt: number | undefined
  inFlight: Deferred.Deferred<void> | undefined
  confirmedAt: number | undefined
  failing: boolean
  logged: { readonly key: string; readonly at: number } | undefined
}

/** What the store reads the clock and writes its lines with, and where its reads run. */
export interface BusyStoreDeps {
  /** A monotonic clock, in milliseconds. */
  readonly now: () => number
  readonly log: (line: string) => void
  /** The scope background reads run in: closed with the server, which interrupts them. */
  readonly scope: Scope.Scope
}

type Decision = 'use' | 'refresh' | 'wait' | 'none'

const isPaused = (entry: Entry, at: number): boolean =>
  entry.failedAt !== undefined && at - entry.failedAt < BUSY_FAILURE_PAUSE_MS

/** What a confirmation does: read again and wait, unless one did within 10 seconds. */
const decideConfirm = (entry: Entry, at: number): Decision => {
  const reused = entry.confirmedAt !== undefined && at - entry.confirmedAt < BUSY_CONFIRM_REUSE_MS
  if (entry.copy !== undefined && reused) return 'use'
  if (entry.inFlight === undefined && isPaused(entry, at)) {
    return entry.copy === undefined ? 'none' : 'use'
  }
  return 'wait'
}

/** What a lookup does with this source's state now. */
const decide = (entry: Entry, request: BusyCopyRequest, at: number): Decision => {
  if (request.purpose === 'confirm') return decideConfirm(entry, at)
  const { copy } = entry
  if (copy !== undefined) {
    const stale = at - copy.readAt >= request.refreshMs
    return stale && entry.inFlight === undefined && !isPaused(entry, at) ? 'refresh' : 'use'
  }
  if (entry.inFlight !== undefined) return 'wait'
  return isPaused(entry, at) ? 'none' : 'wait'
}

/** A line printed once per cause, then at most once per {@link BUSY_LOG_EVERY_MS}. */
const logOnce = (deps: BusyStoreDeps, entry: Entry, key: string, line: string): void => {
  const at = deps.now()
  if (entry.logged?.key === key && at - entry.logged.at < BUSY_LOG_EVERY_MS) return
  entry.logged = { key, at }
  deps.log(line)
}

/** Keep what a read found, and say so when the operator must know. */
const settle = (
  deps: BusyStoreDeps,
  entry: Entry,
  request: BusyCopyRequest,
  read: BusySourceRead
): void => {
  const at = deps.now()
  if (read.ok) {
    const recovered = entry.failing
    entry.copy = { intervals: read.intervals, readAt: at }
    entry.failedAt = undefined
    entry.failing = false
    if (request.purpose === 'confirm') entry.confirmedAt = at
    if (recovered || read.unreadRules > 0 || read.malformed > 0) {
      const counts = { recovered, unreadRules: read.unreadRules, malformed: read.malformed }
      const line = busyReadLine(request.label, counts)
      logOnce(deps, entry, `read:${String(read.unreadRules)}:${String(read.malformed)}`, line)
    }
    return
  }
  entry.failedAt = at
  entry.failing = true
  if (entry.copy !== undefined && at - entry.copy.readAt >= BUSY_COPY_MAX_AGE_MS)
    entry.copy = undefined
  const consequence: BusyConsequence =
    entry.copy !== undefined
      ? { kind: 'copy', minutes: Math.floor((at - entry.copy.readAt) / 60_000) }
      : request.whenUnavailable === 'open'
        ? { kind: 'ignored' }
        : { kind: 'closed' }
  const line = busyFailureLine(request.label, read.failure, consequence)
  logOnce(deps, entry, `${read.failure.kind}:${consequence.kind}`, line)
}

/** The read in flight for this source, started in the background when there is none. */
const startRead = (
  deps: BusyStoreDeps,
  entry: Entry,
  request: BusyCopyRequest
): Effect.Effect<Deferred.Deferred<void>> =>
  Effect.suspend(() => {
    if (entry.inFlight !== undefined) return Effect.succeed(entry.inFlight)
    const done = Deferred.makeUnsafe<void>()
    entry.inFlight = done
    return request.read.pipe(
      Effect.flatMap((read) => Effect.sync(() => settle(deps, entry, request, read))),
      Effect.ensuring(
        Effect.suspend(() => {
          entry.inFlight = undefined
          return Deferred.succeed(done, undefined)
        })
      ),
      Effect.forkIn(deps.scope),
      Effect.as(done)
    )
  })

const lookupOf = (
  deps: BusyStoreDeps,
  entry: Entry,
  purpose: BusyCopyRequest['purpose'] = 'view'
): BusyLookup => {
  const { copy } = entry
  // The last read failed: a confirmation books on a copy of the last hour only.
  const maxAge =
    purpose === 'confirm' && entry.failing ? BUSY_CONFIRM_COPY_MAX_AGE_MS : BUSY_COPY_MAX_AGE_MS
  return copy !== undefined && deps.now() - copy.readAt < maxAge
    ? { kind: 'copy', intervals: copy.intervals }
    : { kind: 'none' }
}

/** A store of busy times for one server, its clock, its log and its scope given. */
export const makeBusyTimesStore = (deps: BusyStoreDeps): BusyTimesCache['Service'] => {
  const entries = new Map<string, Entry>()
  const entryOf = (key: string): Entry => {
    const found = entries.get(key)
    if (found !== undefined) return found
    const created: Entry = {
      copy: undefined,
      failedAt: undefined,
      inFlight: undefined,
      confirmedAt: undefined,
      failing: false,
      logged: undefined,
    }
    entries.set(key, created)
    return created
  }
  const copyOf = (request: BusyCopyRequest): Effect.Effect<BusyLookup> =>
    Effect.suspend(() => {
      const entry = entryOf(request.key)
      const decision = decide(entry, request, deps.now())
      if (decision === 'use' || decision === 'none') {
        return Effect.succeed(lookupOf(deps, entry, request.purpose))
      }
      if (decision === 'refresh')
        return Effect.as(startRead(deps, entry, request), lookupOf(deps, entry))
      return startRead(deps, entry, request).pipe(
        Effect.flatMap(Deferred.await),
        Effect.map(() => lookupOf(deps, entry, request.purpose))
      )
    })
  const prefetch = (request: BusyCopyRequest): Effect.Effect<void> =>
    Effect.suspend(() => {
      const entry = entryOf(request.key)
      const decision = decide(entry, { ...request, purpose: 'view' }, deps.now())
      return decision === 'refresh' || decision === 'wait'
        ? Effect.asVoid(startRead(deps, entry, request))
        : Effect.void
    })
  return { copyOf, prefetch }
}

/**
 * One store per server runtime: its background reads run in the layer's own
 * scope, so a stop interrupts them, and its clock is the process's monotonic
 * one, which the app's development clock never pins.
 */
export const BusyTimesCacheLive = Layer.effect(
  BusyTimesCache,
  Effect.map(Effect.scope, (scope) =>
    makeBusyTimesStore({ now: () => performance.now(), log: (line) => logWarning(line), scope })
  )
)
