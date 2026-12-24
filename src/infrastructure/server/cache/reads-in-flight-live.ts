/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Deferred, Effect, Exit, Layer } from 'effect'
import {
  NO_READS_IN_FLIGHT,
  ReadsInFlight,
  SharedReadFailed,
  type HeldFor,
  type ReadInFlight,
  type ReadsInFlightShape,
  type SharedAnswer,
  type SharedOutcome,
} from '@/application/ports/services/reads-in-flight'
import { logError } from '@/infrastructure/logging/logger'

/**
 * The most late page answers one server holds at once. Past it,
 * a late answer is not held and its island reads again, as before.
 */
export const HELD_ANSWERS_MAX = 256

/**
 * The most characters of late page answers one server holds at once. An
 * answer that would take the total past it is not held: its island reads again.
 * A character of a string takes one byte, or two outside Latin-1: at most 16 MiB.
 */
export const HELD_CHARACTERS_MAX = 8 * 1024 * 1024

/** How much a store may hold of late page answers. */
export interface HeldBounds {
  readonly answers: number
  readonly characters: number
}

/** The late answers a store holds: by read key, then by the reader each is held for. */
type HeldAnswers = Map<string, Map<string, ReadInFlight>>

/** What a store holds of late answers now. */
interface HeldTotals {
  answers: number
  characters: number
}

/** Where a store holds its late answers, within what bounds, and how each lets itself go. */
interface Holder {
  readonly bounds: HeldBounds
  readonly answers: HeldAnswers
  readonly totals: HeldTotals
  readonly releases: WeakMap<ReadInFlight, () => void>
}

/** A late answer to hold: whom for, and its text as its computation writes it. */
interface LateAnswer {
  readonly heldFor: HeldFor
  readonly answer: () => Promise<string>
}

/** What a computation's end says to hold, when it says so (a page's read its page stopped waiting for). */
const lateAnswerOf = (exit: Exit.Exit<SharedAnswer, unknown>): LateAnswer | undefined => {
  if (!Exit.isSuccess(exit)) return undefined
  const { heldFor, answer, left } = exit.value
  return heldFor === undefined || answer === undefined || left ? undefined : { heldFor, answer }
}

/**
 * Place `text` under `key` for `owner`, when nothing is held there for her yet
 * and the bounds allow; let go when its page's wait (`until`) ends.
 */
const placeIn = (
  { bounds, answers, totals, releases }: Holder,
  key: string,
  { stamp, owner, until, text }: HeldFor & { readonly stamp: string; readonly text: string }
): void => {
  const byOwner = answers.get(key) ?? new Map<string, ReadInFlight>()
  if (until.aborted || byOwner.has(owner)) return
  if (totals.answers >= bounds.answers || totals.characters + text.length > bounds.characters)
    return
  totals.answers += 1
  totals.characters += text.length
  const outcome: SharedOutcome = Exit.succeed({ answer: () => Promise.resolve(text), left: false })
  const entry: ReadInFlight = { stamp, settled: Effect.succeed(outcome), until }
  const state = { released: false }
  const release = (): void => {
    if (state.released) return
    state.released = true
    until.removeEventListener('abort', release)
    totals.answers -= 1
    totals.characters -= text.length
    if (byOwner.get(owner) === entry) byOwner.delete(owner)
    if (byOwner.size === 0 && answers.get(key) === byOwner) answers.delete(key)
  }
  byOwner.set(owner, entry)
  answers.set(key, byOwner)
  releases.set(entry, release)
  until.addEventListener('abort', release, { once: true })
}

/** How `holder` holds a late answer: its text written, then placed within its bounds. */
const holdIn =
  (holder: Holder) =>
  (key: string, stamp: string, { heldFor, answer }: LateAnswer): Effect.Effect<void> =>
    heldFor.until.aborted || holder.totals.answers >= holder.bounds.answers
      ? Effect.void
      : Effect.tryPromise({ try: answer, catch: (cause) => new SharedReadFailed({ cause }) }).pipe(
          Effect.map((text) => placeIn(holder, key, { ...heldFor, stamp, text })),
          Effect.tapCause((cause) =>
            Effect.logWarning('[shared reads] a late page answer could not be held', cause)
          ),
          // effect-swallow: logged above; the island reads again, as with nothing held.
          Effect.orElseSucceed(() => undefined)
        )

/**
 * How `holder` holds, should its page say later that it stopped waiting for
 * it, the answer of a page's read that settled before its page said so: its
 * text written then, and placed within the bounds as {@link holdIn} places it.
 */
const holdOnceLate =
  (holder: Holder, key: string, stamp: string) =>
  (exit: Exit.Exit<SharedAnswer, unknown>): void => {
    if (!Exit.isSuccess(exit)) return
    const { heldOnceLate, answer, left } = exit.value
    if (heldOnceLate === undefined || answer === undefined || left) return
    heldOnceLate((heldFor) => {
      if (heldFor.until.aborted || holder.totals.answers >= holder.bounds.answers) return
      void answer().then(
        (text) => placeIn(holder, key, { ...heldFor, stamp, text }),
        // The island reads again, as with nothing held.
        (cause: unknown) => logError('[shared reads] a late page answer could not be held', cause)
      )
    })
  }

/**
 * The reads one server is computing now (`reads-in-flight.ts`): a map from a
 * read's key to its computation, each entry removed by the computation itself
 * as it settles, whatever way it ends. A computation interrupted before it
 * answered settles as `undefined`, so a reader waiting on it computes for
 * herself instead of waiting forever, and is never given the interruption of
 * someone else's request.
 *
 * A computation whose answer says `heldFor` (a page's read its page stopped
 * waiting for) leaves, as it settles, its answer's text under the same stamp
 * for its one reader, apart from the computations in flight (`held`): let go
 * when it is taken, voided, or answered already by joining (`drop`), or when
 * its page's wait ends; never placed when the store already holds one under
 * the same key for the same reader, or holds its bounds ({@link HeldBounds}).
 * A page's read that settled before its page said it stopped waiting for it
 * (`heldOnceLate`) is held the same way the moment its page says so.
 * Nothing of this runs for a computation that says neither.
 */
export const makeReadsInFlight = (
  bounds: HeldBounds = { answers: HELD_ANSWERS_MAX, characters: HELD_CHARACTERS_MAX }
): ReadsInFlightShape => {
  const entries = new Map<string, ReadInFlight>()
  const holder: Holder = {
    bounds,
    answers: new Map(),
    totals: { answers: 0, characters: 0 },
    releases: new WeakMap(),
  }
  const hold = holdIn(holder)

  return {
    shares: true,
    find: (key) => entries.get(key),
    // A store holding nothing answers without a lookup: the reads in time pay nothing.
    held: (key, owner) =>
      holder.answers.size === 0 ? undefined : holder.answers.get(key)?.get(owner),
    lead: (key, stamp, compute) =>
      Effect.suspend(() => {
        const done = Deferred.makeUnsafe<SharedOutcome>()
        const entry: ReadInFlight = { stamp, settled: Deferred.await(done) }
        entries.set(key, entry)
        return compute.pipe(
          Effect.onExit((exit) =>
            Effect.suspend(() => {
              // A later computation under the same key stays for those who ask next.
              if (entries.get(key) === entry) entries.delete(key)
              const outcome: SharedOutcome =
                Exit.isFailure(exit) && Exit.hasInterrupts(exit) ? undefined : exit
              const late = lateAnswerOf(exit)
              if (late === undefined) holdOnceLate(holder, key, stamp)(exit)
              if (late === undefined) return Deferred.succeed(done, outcome)
              return hold(key, stamp, late).pipe(Effect.andThen(Deferred.succeed(done, outcome)))
            })
          )
        )
      }),
    drop: (entry) => holder.releases.get(entry)?.(),
  }
}

/**
 * The reads a runtime shares: a store at a server's own boot, beside the
 * answers it keeps (`read-set-cache-live.ts`), whose write generations decide
 * when two reads are the same; nothing anywhere else.
 */
export const readsInFlightLayerFor = (host: { readonly atServerBoot?: boolean }) =>
  host.atServerBoot === true
    ? Layer.effect(
        ReadsInFlight,
        Effect.sync(() => makeReadsInFlight())
      )
    : Layer.succeed(ReadsInFlight, NO_READS_IN_FLIGHT)
