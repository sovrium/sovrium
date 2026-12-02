/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Duration, Effect } from 'effect'
import { describeWriteListenerUnavailable } from '@/domain/models/process-env/database/database-connection-plan'
import { logWarning } from '@/infrastructure/logging/logger'
import { bumpNoticedTables, bumpWholeDatabase } from './write-generations'
import {
  readNotificationKey,
  readWriteNotice,
  WriteNoticeError,
  WRITES_CHANNEL,
} from './write-notice'
import type {
  ForeignWritesShape,
  ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import type { NotificationKey } from '@/infrastructure/database/notification-signature'
import type { SQL } from 'bun'
import type { Scope } from 'effect'

/**
 * Writes from another process on PostgreSQL: a listener on `sovrium_writes`,
 * and a heartbeat that tells whether it still hears.
 *
 * A writing command (`sovrium seed`, `sovrium import --apply`, a hosted seed)
 * sends a signed notice after each commit and a closing one naming every table
 * it wrote (`command-write-notices.ts`). This listener moves the tables a
 * notice names, or every table on `all`. An unsigned notice, or one signed
 * under another key, moves nothing.
 *
 * `bun:sql`'s `listen` holds ONE dedicated connection, reconnects on its own
 * and calls `onlisten` again, but says nothing when the connection drops, and
 * a notice sent while it was down is lost; neither driver reports a server
 * that stops answering. So the word a server says to the other servers of its
 * database every {@link HEARTBEAT_EVERY_MS} (`server-presence.ts`) is also this
 * listener's heartbeat: it is heard on the listener's own connection, and its
 * return is told here. The listener is **confirmed** while a heartbeat SENT
 * within the last {@link CONFIRMED_WITHIN_MS} has come back: PostgreSQL delivers
 * notices in commit order, so every notice committed before that send has been
 * heard, and a listener that stopped hearing is known within a second, whatever
 * the failure. The window is read on two clocks, the monotonic one and the
 * wall clock, and either one past it is enough: the monotonic clock stops while
 * the machine sleeps, the wall clock does not. While it is not confirmed,
 * nothing kept may be served or stored (`unknown`). When it hears again (the
 * first heartbeat after a gap, or after `onlisten` ran again), every table
 * moves once, before it is confirmed: the notices lost meanwhile are covered.
 *
 * Neither the notices nor the heartbeat are data statements: the word goes on
 * the raw pool, through no drizzle logger, outside every request.
 */

/** How often a heartbeat is sent: with each word the server says. */
export const HEARTBEAT_EVERY_MS = 250

/** How recent the last heartbeat must be for the listener to count as hearing. */
export const CONFIRMED_WITHIN_MS = 750

/**
 * How long after a subscription failed the next one may be tried: a listener
 * that cannot open (a connection limit, a permission, the network) is retried
 * in the background at most this often, never once per heartbeat.
 */
export const RESUBSCRIBE_AFTER_MS = 30_000

/** How long one heartbeat, or one subscription, may take before it counts as failed. */
const STATEMENT_TIMEOUT = Duration.seconds(1)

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
interface SentAt {
  readonly mono: number
  readonly wall: number
}

/** How many sent heartbeats are remembered: far more than one window holds. */
const SENT_REMEMBERED = 64

/** What the listener knows, read by every check. */
interface ListenerState {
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
}

/**
 * How often the warning about dropped notices is repeated at most: any role
 * that may connect may `NOTIFY`, so one line per notice would let it fill the
 * log; the line that follows a quiet spell counts what was dropped meanwhile.
 */
export const DROPPED_WARNING_EVERY_MS = 60_000

/** Count one dropped notice, and warn when none was told within {@link DROPPED_WARNING_EVERY_MS}. */
const noteDropped = (run: ListenerRun): void => {
  const { dropped } = run.state
  dropped.count += 1
  const now = run.now()
  if (dropped.warnedAt !== undefined && now - dropped.warnedAt < DROPPED_WARNING_EVERY_MS) return
  run.warn(
    `[foreign-writes] dropped ${String(dropped.count)} notice(s) on "${WRITES_CHANNEL}" no Sovrium process signed`
  )
  dropped.count = 0
  dropped.warnedAt = now
}

/** Apply one received notice: its tables, or every table, move; anything unsigned moves nothing. */
const onNotice = (run: ListenerRun, raw: string): void => {
  const { state } = run
  const notice = readWriteNotice(state.key, raw)
  if (notice === undefined) {
    noteDropped(run)
    return
  }
  if (notice.kind === 'all') bumpWholeDatabase()
  else bumpNoticedTables(notice.tables)
}

/** Whether a heartbeat sent at `sent` still confirms the listener at `now`, on both clocks. */
const isRecent = (sent: SentAt | undefined, now: SentAt): sent is SentAt =>
  sent !== undefined &&
  now.mono - sent.mono >= 0 &&
  now.mono - sent.mono <= CONFIRMED_WITHIN_MS &&
  now.wall - sent.wall >= 0 &&
  now.wall - sent.wall <= CONFIRMED_WITHIN_MS

/** Remember when heartbeat `number` was sent, forgetting the oldest past {@link SENT_REMEMBERED}. */
const rememberSent = (state: ListenerState, number: number, at: SentAt): void => {
  state.sentAt.set(number, at)
  state.sentAt.delete(number - SENT_REMEMBERED)
}

/**
 * A heartbeat came back: the listener has heard every notice committed before
 * it was sent. After a gap, a reconnection, or a heartbeat that never came
 * back while a later one did (PostgreSQL delivers in commit order, so a missing
 * number is a lost notice, whether or not the driver said it reconnected),
 * every table moves first, then the listener counts as hearing again. Only a
 * number this process sent and still remembers counts, and only one sent after
 * the last one heard; anything else (an old one, anyone else's) proves nothing new.
 */
const onHeartbeat = (state: ListenerState, number: number, now: SentAt): void => {
  const sent = state.sentAt.get(number)
  if (sent === undefined || number <= state.heard) return
  const skipped = number !== state.heard + 1
  if (skipped || !isRecent(state.confirmedAt, now) || state.relistened) bumpWholeDatabase()
  state.relistened = false
  state.heard = number
  state.confirmedAt = sent
}

/** Whether a kept answer may be trusted now. */
const verdictOf = (state: ListenerState, now: SentAt): ForeignWritesVerdict =>
  state.key !== undefined &&
  state.subscribed &&
  !state.relistened &&
  isRecent(state.confirmedAt, now)
    ? 'current'
    : 'unknown'

/** What the subscription and the heartbeat share. */
interface ListenerRun {
  readonly handles: PostgresForeignWritesHandles
  readonly state: ListenerState
  readonly now: () => number
  /** Both clocks at once: when a heartbeat is sent, heard, or a verdict asked. */
  readonly clocks: () => SentAt
  readonly resubscribeAfterMs: number
  readonly warn: (message: string) => void
  /** How to remove the registrations made so far, replaced as a whole. */
  readonly unlisteners: { list: readonly (() => Promise<void>)[] }
}

/** Remove every registration made so far. Never fails. */
const unlistenAll = (run: ListenerRun): Effect.Effect<void> => {
  const { list } = run.unlisteners
  run.unlisteners.list = []
  // effect-promise: total -- each unlisten's rejection is caught.
  return Effect.promise(() =>
    Promise.all(list.map((unlisten) => unlisten().catch(() => undefined)))
  ).pipe(Effect.asVoid)
}

/**
 * Read the key and listen for the notices. A retry after a half-made
 * subscription starts over, so the channel holds one registration. Never
 * fails: the first failure is told once, as the warning an operator reads (the
 * driver's reason, no URL), and a heartbeat retries at most every
 * {@link RESUBSCRIBE_AFTER_MS}; until then the listener answers `unknown`.
 */
const subscribe = (run: ListenerRun): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { handles, state } = run
    yield* unlistenAll(run)
    if (state.key === undefined) state.key = yield* readNotificationKey(handles.pool)
    const onListen = (): void => {
      state.relistened = true
    }
    const listen = (name: string, handle: (payload: string) => void) =>
      Effect.tryPromise({
        try: () => handles.listener.listen(name, handle, onListen),
        catch: (cause) => new WriteNoticeError({ cause }),
      }).pipe(
        Effect.timeout(STATEMENT_TIMEOUT),
        Effect.tap((subscription) =>
          Effect.sync(() => {
            run.unlisteners.list = [...run.unlisteners.list, () => subscription.unlisten()]
          })
        )
      )
    yield* listen(WRITES_CHANNEL, (raw) => onNotice(run, raw))
    // The first `onlisten` is the subscription itself, not a reconnection.
    state.relistened = false
    state.subscribed = true
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        const { state } = run
        state.retryAt = run.now() + run.resubscribeAfterMs
        if (state.warned) return
        state.warned = true
        run.warn(describeWriteListenerUnavailable(reasonOf(cause)))
      })
    ),
    Effect.ignoreCause
  )

/**
 * Why a subscription failed, as the driver said it: its message, never the
 * error's other fields (the URL is left out by the warning that quotes it).
 */
export const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause)
  const inner = error instanceof WriteNoticeError ? error.cause : error
  if (inner instanceof Error) return inner.message
  return Cause.hasInterruptsOnly(cause) ? 'interrupted' : 'the database did not answer in time'
}

/**
 * The number the next heartbeat carries: subscribe first if the listener is
 * not, then remember when the number is taken. `undefined` while the listener
 * is not listening: the missing heartbeat IS the signal. Never fails.
 */
const nextHeartbeat = (run: ListenerRun): Effect.Effect<number | undefined> =>
  Effect.gen(function* () {
    const { state } = run
    if (!state.subscribed && run.now() < state.retryAt) return undefined
    if (!state.subscribed) yield* subscribe(run)
    if (!state.subscribed) return undefined
    state.sent += 1
    // Taken before the statement: what comes back proves every commit before this instant.
    rememberSent(state, state.sent, run.clocks())
    return state.sent
  })

/**
 * The heartbeat a server's word carries for its own listener: asked before
 * each word, told when that word came back.
 */
export interface WordHeartbeat {
  /**
   * The number the next word carries, taken just before it is sent; `undefined`
   * while the listener it would confirm is not listening. Never fails.
   */
  readonly next: Effect.Effect<number | undefined>
  /** The word carrying `number` came back through the listener. */
  readonly returned: (number: number) => void
}

/** A server's write listener: what it knows of other processes' writes, and its heartbeat. */
export interface PostgresForeignWrites {
  readonly writes: Pick<ForeignWritesShape, 'catchUp'>
  /** Carried by the word the server says (`server-presence.ts`). */
  readonly heartbeat: WordHeartbeat
}

/**
 * The listener over `handles`, its subscription living as long as the scope.
 * Never fails: a key that cannot be read, or a channel that cannot be listened
 * on, leaves it answering `unknown`, and each heartbeat tries the subscription
 * again.
 */
export const makePostgresForeignWrites = (
  handles: PostgresForeignWritesHandles
): Effect.Effect<PostgresForeignWrites, never, Scope.Scope> =>
  Effect.gen(function* () {
    const now = handles.now ?? (() => performance.now())
    const wallNow = handles.wallNow ?? (() => Date.now())
    const run: ListenerRun = {
      handles,
      state: {
        key: undefined,
        subscribed: false,
        relistened: false,
        confirmedAt: undefined,
        sent: 0,
        heard: 0,
        sentAt: new Map(),
        retryAt: 0,
        warned: false,
        dropped: { count: 0, warnedAt: undefined },
      },
      now,
      clocks: () => ({ mono: now(), wall: wallNow() }),
      resubscribeAfterMs: handles.resubscribeAfterMs ?? RESUBSCRIBE_AFTER_MS,
      warn: handles.warn ?? ((message) => logWarning(message)),
      unlisteners: { list: [] },
    }
    // The subscription is removed when the scope closes, whichever way it ends.
    yield* Effect.addFinalizer(() => unlistenAll(run))
    yield* subscribe(run)
    return {
      writes: { catchUp: Effect.sync(() => verdictOf(run.state, run.clocks())) },
      heartbeat: {
        next: nextHeartbeat(run),
        returned: (number: number) => onHeartbeat(run.state, number, run.clocks()),
      },
    }
  }).pipe(Effect.withSpan('cache.foreign-writes-listener'))
