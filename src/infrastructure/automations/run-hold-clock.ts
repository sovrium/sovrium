/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When this server last knew, for each run it works on, that its hold was
 * current: the clock the check before a run's next step reads
 * (`run-hold-check-live.ts`).
 *
 * Each instant is read on two clocks at once, the server's monotonic clock and
 * the wall clock, and the time since it is the LARGER of the two elapsed times.
 * The monotonic clock does not advance while the whole host is suspended (a
 * laptop asleep, a virtual machine suspended), the wall clock does; the wall
 * clock can be set back or forward by hand, the monotonic clock cannot. Set
 * forward, the wall clock costs one statement at most: the check asks once and
 * its answer resets the instant. Set back, it never hides a stall, since the
 * monotonic time still counts.
 *
 * A run's instant moves forward when the renewal renewed its hold (taken BEFORE
 * the renewal's statement was sent, so a stall while it waited for the answer
 * still counts), when the check renewed it (taken before its statement too), and
 * when this server wrote the run's hold from now, at its admission or its resume
 * (taken before that statement too), so its first step counts from there. A run
 * never noted so is counted from the check's first sight of it. It only ever
 * moves forward ({@link laterOf}): a
 * renewal and a check in flight together each answer with the instant they took
 * before their statement, and the one answering last may hold the older one.
 * A run the renewal skipped because its own write held its row keeps its older
 * instant: once that grows past the threshold, the check asks once, and its
 * answer resets it. Never stale forever.
 *
 * The renewal forgets the runs this server neither holds nor runs any more. It
 * reads the clock before the registrations, so a run registered and noted while
 * it reads them is never forgotten with the runs that ended.
 */

import { Clock, Context, Effect, HashMap, Layer, Option, Ref } from 'effect'
import {
  RUN_LEASE_MS,
  RUN_LEASE_RENEW_EVERY_MS,
} from '@/infrastructure/database/automation-run-lease'

/**
 * How long after its hold was last known current a run may have lost it: the
 * hold less one renewal interval. Past it, the renewal due next could land after
 * the hold lapsed, so a peer may already have closed the run. Derived from the
 * hold, never a setting.
 */
export const RUN_HOLD_DANGER_MS = RUN_LEASE_MS - RUN_LEASE_RENEW_EVERY_MS

/** One instant, read on both clocks (see the header). */
export interface HoldInstant {
  /** The server's monotonic clock, in milliseconds from an arbitrary origin. */
  readonly monotonicMs: number
  /** The wall clock, in milliseconds since the epoch. */
  readonly wallMs: number
}

/**
 * The time from `since` to `now`: the larger of the two clocks' elapsed times,
 * so a host asleep (the monotonic clock stood still) and a wall clock set back
 * (its time went backwards) each leave the other clock to count.
 */
export const elapsedSince = (since: HoldInstant, now: HoldInstant): number =>
  Math.max(now.monotonicMs - since.monotonicMs, now.wallMs - since.wallMs)

/**
 * The later of a run's known instant and a new one, ordered on the monotonic
 * clock (both were read by this process, where it never runs backwards): the
 * new one on a tie, so a wall clock read after a suspend is kept.
 */
export const laterOf = (known: HoldInstant | undefined, next: HoldInstant): HoldInstant =>
  known !== undefined && known.monotonicMs > next.monotonicMs ? known : next

/** What the check before a run's next step does about its hold. */
export type HoldCheckDecision =
  /** Never noted (no admission or resume here noted it): start counting from now. */
  | 'first-seen'
  /** Known current recently enough: go on, ask nothing. */
  | 'current'
  /** Not known current for longer than the threshold: ask the database, until it answers. */
  | 'ask'

/**
 * The decision for a run whose hold was last known current at `renewedAt`
 * (`undefined` when never seen), at `now`, on the time {@link elapsedSince}.
 */
export const holdCheckDecision = (input: {
  readonly now: HoldInstant
  readonly renewedAt: HoldInstant | undefined
  readonly dangerMs: number
}): HoldCheckDecision => {
  if (input.renewedAt === undefined) return 'first-seen'
  return elapsedSince(input.renewedAt, input.now) > input.dangerMs ? 'ask' : 'current'
}

/** The wait after the first check that could not reach the database. */
export const HOLD_CHECK_FIRST_RETRY_MS = 1000

/**
 * The wait after the check's try number `attempt` (from 0) could not reach the
 * database: 1 s, doubling, never longer than one renewal interval. Short at
 * first, so a blip holds a step back about a second; bounded by the renewal
 * interval, so a database that comes back is seen within one, and a waiting run
 * never asks more often than the renewal does once the outage lasts.
 */
export const holdCheckRetryDelayMs = (attempt: number): number =>
  Math.min(HOLD_CHECK_FIRST_RETRY_MS * 2 ** Math.min(attempt, 30), RUN_LEASE_RENEW_EVERY_MS)

/**
 * Keep, of `known`, the runs in `keep` and every run noted since `before` was
 * read: one noted meanwhile was registered before it was noted, so perhaps after
 * `keep` was read; the next prune judges it.
 */
const keptSince = (
  known: HashMap.HashMap<string, HoldInstant>,
  keep: ReadonlySet<string>,
  before: HashMap.HashMap<string, HoldInstant> | undefined
) =>
  HashMap.filter(
    known,
    (instant, runId) =>
      keep.has(runId) ||
      (before !== undefined && Option.getOrUndefined(HashMap.get(before, runId)) !== instant)
  )

/**
 * The instants after a renewal at `at`: each run it renewed moves forward to
 * `at` ({@link laterOf}); a run it skipped keeps its own; a run in neither `held`
 * nor `running` is forgotten, unless noted since `before` (see {@link keptSince}).
 */
export const afterRenewal = (
  known: HashMap.HashMap<string, HoldInstant>,
  input: {
    readonly at: HoldInstant
    readonly held: readonly string[]
    readonly skipped: readonly string[]
    readonly running: readonly string[]
    readonly before?: HashMap.HashMap<string, HoldInstant>
  }
): HashMap.HashMap<string, HoldInstant> => {
  const skipped = new Set(input.skipped)
  const kept = keptSince(known, new Set([...input.held, ...input.running]), input.before)
  return input.held
    .filter((runId) => !skipped.has(runId))
    .reduce(
      (next, runId) =>
        HashMap.set(
          next,
          runId,
          laterOf(Option.getOrUndefined(HashMap.get(next, runId)), input.at)
        ),
      kept
    )
}

/** Now, on both clocks, read from Effect's clock service (a test clock in a test). */
export const holdClockNow: Effect.Effect<HoldInstant> = Effect.map(
  Effect.all([Clock.monotonicTimeNanos, Clock.currentTimeMillis]),
  ([monotonicNanos, wallMs]) => ({ monotonicMs: Number(monotonicNanos / 1_000_000n), wallMs })
)

/** Each run's last instant its hold was known current (see the header). */
export class RunHoldClock extends Context.Service<
  RunHoldClock,
  { readonly renewedAt: Ref.Ref<HashMap.HashMap<string, HoldInstant>> }
>()('RunHoldClock') {}

/** An empty clock per runtime. */
export const RunHoldClockLive = Layer.effect(
  RunHoldClock,
  Effect.map(Ref.make(HashMap.empty<string, HoldInstant>()), (renewedAt) =>
    RunHoldClock.of({ renewedAt })
  )
)

/** The instant run `runId` was last known current, if it was ever seen. */
export const knownCurrentAt = (clock: RunHoldClock['Service'], runId: string) =>
  Effect.map(Ref.get(clock.renewedAt), (known) => Option.getOrUndefined(HashMap.get(known, runId)))

/** Run `runId` was known current at `at`, unless it already was later ({@link laterOf}). */
export const noteCurrent = (clock: RunHoldClock['Service'], runId: string, at: HoldInstant) =>
  Ref.update(clock.renewedAt, (known) =>
    HashMap.set(known, runId, laterOf(Option.getOrUndefined(HashMap.get(known, runId)), at))
  )

/**
 * Forget every run but those `running` answers (the runs registered here): what
 * an idle server's renewal does instead of a statement, so a run that began and
 * ended between two renewals is not remembered for good. A run noted while the
 * registrations are read is kept (see {@link keptSince}). Nothing when the
 * runtime keeps no clock.
 */
export const forgetRunsNotRunning = (running: Effect.Effect<readonly string[]>) =>
  Effect.flatMap(Effect.serviceOption(RunHoldClock), (clock) =>
    Option.isNone(clock)
      ? Effect.void
      : Effect.gen(function* () {
          const before = yield* Ref.get(clock.value.renewedAt)
          const keep = new Set(yield* running)
          yield* Ref.update(clock.value.renewedAt, (known) => keptSince(known, keep, before))
        })
  )

/**
 * Tell the clock what a renewal sent at `at` found, `running` answering the runs
 * registered here (see {@link afterRenewal}); nothing when the runtime keeps no
 * clock.
 */
export const noteHoldsRenewed = (input: {
  readonly at: HoldInstant
  readonly held: readonly string[]
  readonly skipped: readonly string[]
  readonly running: Effect.Effect<readonly string[]>
}) =>
  Effect.flatMap(Effect.serviceOption(RunHoldClock), (clock) =>
    Option.isNone(clock)
      ? Effect.void
      : Effect.gen(function* () {
          const before = yield* Ref.get(clock.value.renewedAt)
          const running = yield* input.running
          yield* Ref.update(clock.value.renewedAt, (known) =>
            afterRenewal(known, { ...input, running, before })
          )
        })
  )
