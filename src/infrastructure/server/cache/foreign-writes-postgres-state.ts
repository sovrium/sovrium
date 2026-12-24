/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import type { ForeignWritesVerdict } from '@/application/ports/services/foreign-writes'
import type { NotificationKey } from '@/infrastructure/database/notification-signature'
import type { SQL } from 'bun'
import type { Duration } from 'effect'

/**
 * What the PostgreSQL write listener knows and how its verdict is read
 * (`foreign-writes-postgres.ts`): its state, the trust window, and the wait
 * for its next proof.
 */

/** How recent the last heartbeat must be for the listener to count as hearing. */
export const CONFIRMED_WITHIN_MS = 750
/** The handles the listener works through. Injected by the tests; production builds them. */
export interface PostgresForeignWritesHandles {
  /** Where the `LISTEN` connection is opened (its own connection, beside the pool). */
  readonly listener: Pick<SQL, 'listen'>
  /** Where the key is read: the primary's pool. */
  readonly pool: SQL
  /** The monotonic clock, in milliseconds. */
  readonly now?: () => number
  /** The wall clock, in milliseconds; `Date.now` by default. */
  readonly wallNow?: () => number
  /** How long after a failed subscription the next is tried; {@link RESUBSCRIBE_AFTER_MS} by default. */
  readonly resubscribeAfterMs?: number
  /** Where the operator's warning goes; the log by default. */
  readonly warn?: (message: string) => void
}

/** When a heartbeat was sent, on both clocks. */
export interface SentAt {
  readonly mono: number
  readonly wall: number
}

/** How many sent heartbeats are remembered: far more than one window holds. */
export const SENT_REMEMBERED = 64

/** What the listener knows, read by every check. */
export interface ListenerState {
  key: NotificationKey | undefined
  subscribed: boolean
  /** `onlisten` ran again since the last heartbeat: notices may have been lost. */
  relistened: boolean
  /**
   * When the latest heartbeat that came back had been SENT: every notice
   * committed before that moment has been heard.
   */
  confirmedAt: SentAt | undefined
  /** The number of the last heartbeat sent. */
  sent: number
  /** The number of the last heartbeat that came back. */
  heard: number
  /** When each recent heartbeat was sent, by number. */
  sentAt: Map<number, SentAt>
  /** When a subscription may be tried again after one failed, on the monotonic clock. */
  retryAt: number
  /** Whether the listener's failure to open was told: once, never per retry. */
  warned: boolean
  /** The unsigned notices dropped since the last warning, and when that warning was told. */
  readonly dropped: { count: number; warnedAt: number | undefined }
  /**
   * How many times each channel of the listen connection was listened on: the
   * write notices' (by the current subscription) and the one the heartbeat
   * rides. The driver re-listens each channel on its own after a reconnection,
   * so a heartbeat may come back while the write notices' channel is not
   * listened on yet: the listener is trusted only once that channel has been
   * listened on at least as often as the heartbeat's.
   */
  readonly listens: { writes: number; heartbeat: number }
  /** The `onlisten` of the current subscription: one left by a subscription given up counts nothing. */
  liveOnListen: (() => void) | undefined
}
/** Whether a heartbeat sent at `sent` still confirms the listener at `now`, on both clocks. */
export const isRecent = (sent: SentAt | undefined, now: SentAt): sent is SentAt =>
  sent !== undefined &&
  now.mono - sent.mono >= 0 &&
  now.mono - sent.mono <= CONFIRMED_WITHIN_MS &&
  now.wall - sent.wall >= 0 &&
  now.wall - sent.wall <= CONFIRMED_WITHIN_MS

/** Remember when heartbeat `number` was sent, forgetting the oldest past {@link SENT_REMEMBERED}. */
export const rememberSent = (state: ListenerState, number: number, at: SentAt): void => {
  state.sentAt.set(number, at)
  state.sentAt.delete(number - SENT_REMEMBERED)
}
/**
 * Whether the write notices' channel has been listened on again after every
 * time the heartbeat's channel was: a heartbeat proves nothing about a channel
 * the connection does not listen on.
 */
export const writesListenedAgain = (state: ListenerState): boolean =>
  state.listens.writes >= state.listens.heartbeat

/** Whether a kept answer may be trusted now. */
export const verdictOf = (state: ListenerState, now: SentAt): ForeignWritesVerdict =>
  state.key !== undefined &&
  state.subscribed &&
  !state.relistened &&
  writesListenedAgain(state) &&
  isRecent(state.confirmedAt, now)
    ? 'current'
    : 'unknown'

/**
 * Whether the verdict is `unknown` only because the last proof is old: the
 * listener listens, its key is read, no reconnection is pending, and it was
 * confirmed once, but by no heartbeat sent within the window.
 */
export const onlyProofIsOld = (state: ListenerState, now: SentAt): boolean =>
  state.key !== undefined &&
  state.subscribed &&
  !state.relistened &&
  writesListenedAgain(state) &&
  state.confirmedAt !== undefined &&
  !isRecent(state.confirmedAt, now)

/** The next heartbeat that comes back; interrupted, it stops waiting and leaves nothing behind. */
export const nextProof = (run: ListenerRun): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const wake = (): void => resume(Effect.void)
    run.proofWaiters.add(wake)
    return Effect.sync(() => run.proofWaiters.delete(wake))
  })

/**
 * The verdict, waited for at most `within` while it is `unknown` only because
 * the last proof is old: a heartbeat that comes back but is itself old (sent
 * before the window) is no reason to stop waiting. Asked again once the wait
 * ends, so `current` means exactly what {@link verdictOf} means.
 */
export const verdictWithin = (
  run: ListenerRun,
  within: Duration.Duration
): Effect.Effect<ForeignWritesVerdict> => {
  const untilProof: Effect.Effect<void> = Effect.suspend(() =>
    onlyProofIsOld(run.state, run.clocks())
      ? Effect.andThen(nextProof(run), untilProof)
      : Effect.void
  )
  return untilProof.pipe(
    Effect.timeoutOption(within),
    Effect.andThen(Effect.sync(() => verdictOf(run.state, run.clocks())))
  )
}

/** What the subscription and the heartbeat share. */
export interface ListenerRun {
  readonly handles: PostgresForeignWritesHandles
  readonly state: ListenerState
  readonly now: () => number
  /** Both clocks at once: when a heartbeat is sent, heard, or a verdict asked. */
  readonly clocks: () => SentAt
  readonly resubscribeAfterMs: number
  readonly warn: (message: string) => void
  /** How to remove the registrations made so far, replaced as a whole. */
  readonly unlisteners: { list: readonly (() => Promise<void>)[] }
  /** Whoever waits for the next heartbeat to come back ({@link nextProof}). */
  readonly proofWaiters: Set<() => void>
}
