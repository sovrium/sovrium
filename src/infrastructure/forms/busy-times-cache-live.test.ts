/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Exit, Scope } from 'effect'
import {
  BUSY_CONFIRM_REUSE_MS,
  BUSY_CONFIRM_COPY_MAX_AGE_MS,
  BUSY_COPY_MAX_AGE_MS,
  BUSY_FAILURE_PAUSE_MS,
  BUSY_LOG_EVERY_MS,
  makeBusyTimesStore,
} from './busy-times-cache-live'
import type { BusyCopyRequest } from '@/application/ports/services/busy-times-cache'
import type { BusySourceRead } from '@/domain/models/app/forms/form-appointment-busy-service'

const MINUTE = 60_000
const HOUR_BUSY = { start: 1000, end: 2000 }

/** A store on a clock the test moves, a log it keeps, and a source whose answers it scripts. */
const harness = () => {
  const clock = { at: 0 }
  const lines: string[] = []
  const answers: BusySourceRead[] = []
  const calls = { count: 0 }
  // Each read takes its answer from `answers` (the last one again once they run out),
  // and waits for `gate` when one is set, so a test can hold a read in flight.
  const gate: { current: Deferred.Deferred<void> | undefined } = { current: undefined }
  const read: Effect.Effect<BusySourceRead> = Effect.suspend(() => {
    calls.count += 1
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!
    return gate.current === undefined
      ? Effect.succeed(answer)
      : Effect.as(Deferred.await(gate.current), answer)
  })
  const scope = Scope.makeUnsafe()
  const store = makeBusyTimesStore({
    now: () => clock.at,
    log: (line) => lines.push(line),
    scope,
  })
  const request = (purpose: BusyCopyRequest['purpose'] = 'view'): BusyCopyRequest => ({
    key: 'consultation/slot/work',
    label: { form: 'consultation', question: 'slot', source: 'work' },
    refreshMs: 5 * MINUTE,
    purpose,
    whenUnavailable: 'close',
    read,
  })
  const lookup = (purpose?: BusyCopyRequest['purpose']) =>
    Effect.runPromise(store.copyOf(request(purpose)))
  /** Let the background fibers run. */
  const settle = () => Effect.runPromise(Effect.yieldNow.pipe(Effect.repeat({ times: 5 })))
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
  return { clock, lines, answers, calls, gate, store, request, lookup, settle, close }
}

const busy = (intervals = [HOUR_BUSY]): BusySourceRead => ({
  ok: true,
  intervals,
  unreadRules: 0,
  malformed: 0,
})
const down: BusySourceRead = { ok: false, failure: { kind: 'answered', status: 503 } }

describe('the busy times store', () => {
  test('a source with no copy is read and waited for; a fresh copy causes no read', async () => {
    const h = harness()
    h.answers.push(busy())
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    h.clock.at = 4 * MINUTE
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    expect(h.calls.count).toBe(1)
    await h.close()
  })

  test('a stale copy is served while one background read runs', async () => {
    const h = harness()
    h.answers.push(busy(), busy([{ start: 3000, end: 4000 }]))
    await h.lookup()
    h.clock.at = 6 * MINUTE
    h.gate.current = Deferred.makeUnsafe<void>()
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    await h.settle()
    expect(h.calls.count).toBe(2)
    Effect.runSync(Deferred.succeed(h.gate.current, undefined))
    await h.settle()
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [{ start: 3000, end: 4000 }] })
    expect(h.calls.count).toBe(2)
    await h.close()
  })

  test('many callers at once share one read', async () => {
    const h = harness()
    h.answers.push(busy())
    h.gate.current = Deferred.makeUnsafe<void>()
    const waiting = Array.from({ length: 30 }, () => h.lookup())
    await h.settle()
    Effect.runSync(Deferred.succeed(h.gate.current, undefined))
    const lookups = await Promise.all(waiting)
    expect(lookups.every((lookup) => lookup.kind === 'copy')).toBe(true)
    expect(h.calls.count).toBe(1)
    await h.close()
  })

  test('a failed read is remembered for 60 seconds, whatever the traffic', async () => {
    const h = harness()
    h.answers.push(down)
    expect(await h.lookup()).toEqual({ kind: 'none' })
    h.clock.at = BUSY_FAILURE_PAUSE_MS - 1
    expect(await h.lookup()).toEqual({ kind: 'none' })
    expect(await h.lookup('confirm')).toEqual({ kind: 'none' })
    expect(h.calls.count).toBe(1)
    h.clock.at = BUSY_FAILURE_PAUSE_MS
    await h.lookup()
    expect(h.calls.count).toBe(2)
    await h.close()
  })

  test('a copy keeps being used through a failure, and is dropped after 24 hours', async () => {
    const h = harness()
    h.answers.push(busy(), down)
    await h.lookup()
    h.clock.at = 6 * MINUTE
    expect(await h.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    await h.settle()
    expect(h.lines.at(-1)).toContain('(answered 503); using the copy read 6 minutes ago.')
    h.clock.at = BUSY_COPY_MAX_AGE_MS
    expect(await h.lookup()).toEqual({ kind: 'none' })
    await h.close()
  })

  test('a confirmation reads again and waits, unless one did within 10 seconds', async () => {
    const h = harness()
    h.answers.push(busy())
    await h.lookup()
    h.clock.at = MINUTE
    await h.lookup('confirm')
    expect(h.calls.count).toBe(2)
    h.clock.at = MINUTE + BUSY_CONFIRM_REUSE_MS - 1
    await h.lookup('confirm')
    expect(h.calls.count).toBe(2)
    h.clock.at = MINUTE + BUSY_CONFIRM_REUSE_MS
    await h.lookup('confirm')
    expect(h.calls.count).toBe(3)
    await h.close()
  })

  test('the log says when a source fails, at most once per 10 minutes, and when it recovers', async () => {
    const h = harness()
    h.answers.push(down)
    await h.lookup()
    expect(h.lines).toEqual([
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' could not be read (answered 503); no time is offered until it is read.",
    ])
    h.clock.at = BUSY_FAILURE_PAUSE_MS
    await h.lookup()
    expect(h.lines).toHaveLength(1)
    h.clock.at = BUSY_LOG_EVERY_MS
    await h.lookup()
    expect(h.lines).toHaveLength(2)
    h.answers.splice(0, 1, busy())
    h.clock.at = BUSY_LOG_EVERY_MS + BUSY_FAILURE_PAUSE_MS
    await h.lookup()
    expect(h.lines.at(-1)).toBe(
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' are read again."
    )
    await h.close()
  })

  test('a prefetch starts a read without waiting, and none when the copy is fresh', async () => {
    const h = harness()
    h.answers.push(busy())
    await Effect.runPromise(h.store.prefetch(h.request()))
    await h.settle()
    expect(h.calls.count).toBe(1)
    await Effect.runPromise(h.store.prefetch(h.request()))
    expect(h.calls.count).toBe(1)
    await h.close()
  })

  test('a confirmation whose fresh read fails books on a copy of the last hour only', async () => {
    const h = harness()
    h.answers.push(busy(), down)
    await h.lookup()
    h.clock.at = BUSY_CONFIRM_COPY_MAX_AGE_MS - 60_000
    expect(await h.lookup('confirm')).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    const late = harness()
    late.answers.push(busy(), down)
    await late.lookup()
    late.clock.at = BUSY_CONFIRM_COPY_MAX_AGE_MS + 60_000
    expect(await late.lookup('confirm')).toEqual({ kind: 'none' })
    // Browsing still shows the copy, up to a day old.
    expect(await late.lookup()).toEqual({ kind: 'copy', intervals: [HOUR_BUSY] })
    await h.close()
    await late.close()
  })
})
