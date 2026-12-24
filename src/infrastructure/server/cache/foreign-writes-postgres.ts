/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Duration, Effect } from 'effect'
import { describeWriteListenerUnavailable } from '@/domain/models/process-env/database/database-connection-plan'
import { logWarning } from '@/infrastructure/logging/logger'
import {
  rememberSent,
  verdictOf,
  verdictWithin,
  type ListenerRun,
  type PostgresForeignWritesHandles,
} from './foreign-writes-postgres-state'
import { bumpNoticedTables, bumpWholeDatabase } from './write-generations'
import {
  readNotificationKey,
  readWriteNotice,
  WriteNoticeError,
  WRITES_CHANNEL,
} from './write-notice'
import type { ForeignWritesShape } from '@/application/ports/services/foreign-writes'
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
 * within the last `CONFIRMED_WITHIN_MS` (750 ms) has come back: PostgreSQL delivers
 * notices in commit order, so every notice committed before that send has been
 * heard, and a listener that stopped hearing is known within a second, whatever
 * the failure. The window is read on two clocks, the monotonic one and the
 * wall clock, and either one past it is enough: the monotonic clock stops while
 * the machine sleeps, the wall clock does not. While it is not confirmed,
 * nothing kept may be served or stored (`unknown`).
 *
 * Every table moves once, before the listener is confirmed again, only when a
 * notice may have been lost: a heartbeat number that never came back while a
 * later one did, a reconnection `onlisten` reported, or the first proof after
 * the subscription itself. A heartbeat that merely comes back late, in order,
 * moves nothing: on one connection PostgreSQL delivers every notice in commit
 * order, so it proves every notice committed before it was sent was heard,
 * however late it arrives. It confirms the listener from its send, as any
 * heartbeat does, and lateness alone only keeps the verdict `unknown` until a
 * heartbeat sent within the window comes back (`catchUpWithin` waits for it).
 *
 * Neither the notices nor the heartbeat are data statements: the word goes on
 * the raw pool, through no drizzle logger, outside every request.
 */

/** How often a heartbeat is sent: with each word the server says. */
export const HEARTBEAT_EVERY_MS = 250

/**
 * How long after a subscription failed the next one may be tried: a listener
 * that cannot open (a connection limit, a permission, the network) is retried
 * in the background at most this often, never once per heartbeat.
 */
export const RESUBSCRIBE_AFTER_MS = 30_000

/** How long one heartbeat, or one subscription, may take before it counts as failed. */
const STATEMENT_TIMEOUT = Duration.seconds(1)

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

/**
 * A heartbeat came back: the listener has heard every notice committed before
 * it was sent. After a reconnection, a heartbeat that never came back while a
 * later one did (PostgreSQL delivers in commit order, so a missing number is a
 * lost notice, whether or not the driver said it reconnected), or as the first
 * proof since the subscription, every table moves first, then the listener
 * counts as hearing again. One that is only late moves nothing. Only a number
 * this process sent and still remembers counts, and only one sent after the
 * last one heard; anything else (an old one, anyone else's) proves nothing new.
 * Whoever waits for a proof is woken.
 */
const onHeartbeat = (run: ListenerRun, number: number): void => {
  const { state } = run
  const sent = state.sentAt.get(number)
  if (sent === undefined || number <= state.heard) return
  const skipped = number !== state.heard + 1
  if (skipped || state.relistened || state.confirmedAt === undefined) bumpWholeDatabase()
  state.relistened = false
  state.heard = number
  state.confirmedAt = sent
  const waiting = [...run.proofWaiters]
  run.proofWaiters.clear()
  waiting.forEach((wake) => wake())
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
      if (state.liveOnListen === onListen) state.listens.writes += 1
    }
    state.liveOnListen = onListen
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
    // Listened on now, on the connection the heartbeat's channel is listened on too.
    state.listens.writes = Math.max(state.listens.writes, state.listens.heartbeat)
    state.subscribed = true
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        const { state } = run
        // A subscription given up on counts nothing should it land later.
        state.liveOnListen = undefined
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
  /**
   * The channel the words ride was listened on, at its subscription or after a
   * reconnection (its `onlisten`): the listener is trusted again only once the
   * write notices' channel has been listened on as often.
   */
  readonly listened: () => void
}

/** A server's write listener: what it knows of other processes' writes, and its heartbeat. */
export interface PostgresForeignWrites {
  readonly writes: Pick<ForeignWritesShape, 'catchUp' | 'catchUpWithin'>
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
        listens: { writes: 0, heartbeat: 0 },
        liveOnListen: undefined,
      },
      now,
      clocks: () => ({ mono: now(), wall: wallNow() }),
      resubscribeAfterMs: handles.resubscribeAfterMs ?? RESUBSCRIBE_AFTER_MS,
      warn: handles.warn ?? ((message) => logWarning(message)),
      unlisteners: { list: [] },
      proofWaiters: new Set(),
    }
    // The subscription is removed when the scope closes, whichever way it ends.
    yield* Effect.addFinalizer(() => unlistenAll(run))
    yield* subscribe(run)
    return {
      writes: {
        catchUp: Effect.sync(() => verdictOf(run.state, run.clocks())),
        catchUpWithin: (within: Duration.Duration) => verdictWithin(run, within),
      },
      heartbeat: {
        next: nextHeartbeat(run),
        returned: (number: number) => onHeartbeat(run, number),
        listened: () => {
          run.state.listens.heartbeat += 1
        },
      },
    }
  }).pipe(Effect.withSpan('cache.foreign-writes-listener'))
