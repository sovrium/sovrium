/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { Duration, Effect, Schedule } from 'effect'
import { logError } from '@/infrastructure/logging/logger'
import { reasonOf } from './foreign-writes-postgres'
import {
  PRESENCE_EVERY_MS,
  RESUBSCRIBE_AFTER_MS,
  SERVERS_CHANNEL,
  STATEMENT_TIMEOUT,
  WORDS_REMEMBERED,
  WORD_GIVEN_UP_AFTER_MS,
  newRun,
  newSpell,
  type PresenceRun,
  type ServerPresence,
  type ServerPresenceHandles,
  type Word,
} from './server-presence-state'
import { heard, tellWhenAloneAgain, wordOut } from './server-presence-words'
import { presenceOf, wakeWaiters } from './server-presence-writes'
import { watchWriteBumps } from './write-generations'
import { WriteNoticeError } from './write-notice'
import type {
  ForeignWritesShape,
  ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import type { Cause, Scope } from 'effect'

/**
 * Whether this server is the only one serving its PostgreSQL database.
 *
 * A server keeps answers in memory only while it is the one server of its
 * database. So every server says it is there, on one channel per database,
 * every {@link PRESENCE_EVERY_MS}, and listens for the others: while another
 * server was heard within the last {@link ALONE_AFTER_MS}, nothing kept is
 * served or stored (`unknown`), and each time one is heard every table moves.
 * Two servers on one database (a second container, the old and the new one
 * while a deployment rolls) therefore both read every answer from the database.
 *
 * A server counts as alone only once it has listened for a whole
 * {@link ALONE_AFTER_MS} without hearing anyone: after its start, after its
 * listener reconnects and after the last word of a server that left. The time
 * is read on two clocks, as the heartbeat's is: the monotonic one stops while
 * the machine sleeps. A server says once, in its log, that it stopped keeping
 * because it hears another, and once that it is alone again.
 *
 * ## One word for both
 *
 * The word a server says is also its listener's heartbeat: it carries the
 * sender's id and a value drawn for that word alone, and the server that sent
 * it reads its return as the proof its listener still hears
 * (`foreign-writes-postgres.ts`). To any other server it says one thing, "a
 * server is there": hearing it can only withhold trust, never grant it, and
 * it is not signed. A word naming this server with a value it did not draw is
 * heard as another server's. It is not a data statement and runs outside
 * every request.
 *
 * A server whose connection budget leaves no room to listen still says it is
 * there: it keeps nothing itself.
 *
 * ## A server nobody calls says nothing
 *
 * A listening server stops speaking once nothing has asked it anything for
 * `quietAfterMs` (the time after which its pool closes an idle connection), so
 * the connection its words went through is closed like any other and the
 * server holds only the one that listens. It speaks again at the first
 * statement a request or a run sends the database, and at the first write of
 * its own; what it kept is read from the database once after such a spell.
 *
 * ## When a write is taken
 *
 * Every statement that may change what a server keeps passes here before it
 * leaves, and a transaction before it commits (`database/sql/own-write-admission.ts`):
 * a request, a schedule, a background sweep alike. A write is taken when both
 * hold:
 *
 *  - every other server has had the time to stop keeping: the first word of
 *    the spell has been out for longer than {@link ALONE_AFTER_MS}, or, for a
 *    listening server that had heard no other for a whole {@link ALONE_AFTER_MS}
 *    before it spoke, its own word has come back (every server that could be
 *    keeping would have been heard first);
 *  - this server spoke just now: a word it began within the last
 *    {@link OWN_WORD_WITHIN_MS} is known to have gone out (it came back through
 *    the listener; for a server without one, its statement answered), so the
 *    others are still hearing it when the write commits.
 *
 * A write that arrives sooner waits: under a second after a silence, nothing
 * while the server is speaking. Reads are answered at once. A word that went
 * out more than {@link OWN_WORD_WITHIN_MS} after the one before it began
 * starts another spell. A write is refused, to be sent again, only when the
 * words failed for {@link WRITE_WAIT_CEILING_MS} or the wait reached
 * {@link WRITE_WAIT_LONGEST_MS}.
 */

/** Tell a failure with its reason, once per streak; a server that is stopping tells nothing. */
const failed =
  (run: PresenceRun, what: string) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
    Effect.sync(() => {
      const { state } = run
      if (state.stopped || run.handles.stopping?.() === true) return
      const complain = run.handles.complain ?? logError
      if (!state.failing) complain(`[server-presence] ${what} (${reasonOf(cause)})`, cause)
      state.failing = true
    })

/**
 * Listen for the other servers, when this one has a listener and is not
 * listening yet. Never fails: a subscription that cannot be made is told once
 * and tried again after {@link RESUBSCRIBE_AFTER_MS}.
 */
const subscribe = (run: PresenceRun): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { handles, state } = run
    const { listener } = handles
    if (listener === undefined || state.subscribed || run.mono() < state.retryAt) return
    state.retryAt = run.mono() + RESUBSCRIBE_AFTER_MS
    // Run at the subscription and at each reconnection: the wait starts over, and
    // the write listener learns its heartbeat's channel was listened on again,
    // never by a subscription given up on (it is undone as it lands).
    const attempt: { listening?: ReturnType<typeof listener.listen>; givenUp?: true } = {}
    const listening = (): void => {
      state.quietSince = run.moment()
      if (attempt.givenUp === undefined) handles.heartbeat?.listened()
    }
    const subscription = yield* Effect.tryPromise({
      try: () => (attempt.listening = listener.listen(SERVERS_CHANNEL, heard(run), listening)),
      catch: (cause) => new WriteNoticeError({ cause }),
    }).pipe(
      Effect.timeout(STATEMENT_TIMEOUT),
      // A subscription given up on may still be made later: it is undone then, or
      // this server would hear its own words twice, the second time as another's.
      Effect.tapError(() =>
        Effect.sync(() => {
          attempt.givenUp = true
          void attempt.listening
            ?.then(
              (late) => late.unlisten(),
              () => undefined
            )
            .catch((cause: unknown) => {
              const complain = run.handles.complain ?? logError
              complain('[server-presence] a late subscription could not be undone', cause)
            })
        })
      )
    )
    run.unlisteners.list = [...run.unlisteners.list, () => subscription.unlisten()]
    state.quietSince = run.moment()
    state.subscribed = true
  }).pipe(
    Effect.tapCause(failed(run, 'the other servers of this database cannot be heard')),
    Effect.ignoreCause
  )

/** Remember a word until it comes back, forgetting the oldest past {@link WORDS_REMEMBERED}. */
const rememberWord = (run: PresenceRun, value: string, word: Word): void => {
  const { words } = run.state
  words.set(value, word)
  if (words.size <= WORDS_REMEMBERED) return
  const oldest = words.keys().next()
  if (oldest.done !== true) words.delete(oldest.value)
}

/** Give back what the words went through. Never fails. */
const rest = (run: PresenceRun): Effect.Effect<void> => {
  const { rest: giveBack } = run.handles
  // effect-promise: total -- `rest` never rejects, by its contract.
  return giveBack === undefined ? Effect.void : Effect.promise(() => giveBack())
}

/**
 * Send one word and wait for its statement to answer, however long that
 * takes: a word that answers late is still out. One that has not answered
 * after {@link WORD_GIVEN_UP_AFTER_MS} is given up, what it went through is
 * given back, and the next word starts afresh.
 */
const send = (run: PresenceRun, value: string, word: Word): Effect.Effect<void, WriteNoticeError> =>
  Effect.suspend(() => {
    const sent = run.handles.pool.notify(SERVERS_CHANNEL, `${run.id}:${value}`)
    // Told as soon as the statement answers, whether or not anything still waits for it.
    void sent.then(
      () => wordOut(run, word),
      () => undefined
    )
    return Effect.tryPromise({
      try: () => sent,
      catch: (cause) => new WriteNoticeError({ cause }),
    }).pipe(
      Effect.timeout(Duration.millis(WORD_GIVEN_UP_AFTER_MS)),
      Effect.catchTag('TimeoutError', (cause) =>
        Effect.andThen(rest(run), Effect.fail(new WriteNoticeError({ cause })))
      )
    )
  })

/**
 * Say this server is there, through `inBackground`: one word at a time,
 * carrying its listener's heartbeat when it has one. The word is claimed at
 * once, before it is handed on, so however many callers ask in the same
 * instant (every waiting write, woken together) one word is said. Never
 * fails: a word that could not be sent is told once per streak.
 */
const say = (
  run: PresenceRun,
  inBackground: (word: Effect.Effect<void>) => Effect.Effect<void>
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const { state, handles } = run
    if (state.saying || state.stopped) return Effect.void
    state.saying = true
    const word = Effect.gen(function* () {
      const number = handles.heartbeat === undefined ? undefined : yield* handles.heartbeat.next
      const value = randomBytes(8).toString('hex')
      // Taken before the statement: the word goes out no earlier than this.
      const word: Word = { began: run.moment(), number, out: undefined, back: false }
      state.lastBegan = word.began
      rememberWord(run, value, word)
      yield* send(run, value, word)
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.andThen(
          Effect.sync(() => {
            state.failingSince ??= run.mono()
            state.lastFailure = reasonOf(cause)
            wakeWaiters(run)
          }),
          failed(run, 'this server could not say it is there')(cause)
        )
      ),
      Effect.ignoreCause,
      Effect.ensuring(
        Effect.sync(() => {
          state.saying = false
        })
      )
    )
    return inBackground(word)
  })

/** Whether nobody has asked this server anything for long enough to stop speaking. */
const nobodyCalls = (run: PresenceRun): boolean => {
  const { quietAfterMs, listener } = run.handles
  const { state } = run
  return (
    listener !== undefined &&
    quietAfterMs !== undefined &&
    state.waiting === 0 &&
    !state.saying &&
    run.mono() - state.askedAt >= quietAfterMs
  )
}

/**
 * One turn of the server's clock: a word while somebody calls, nothing while
 * nobody does. The word is not waited for, so the turns keep their pace.
 */
const turn = (run: PresenceRun, speak: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.suspend(() => {
    const { state } = run
    tellWhenAloneAgain(run)
    // What no word tells (time alone, a retired pool, a deadline) is looked at once a turn.
    wakeWaiters(run)
    if (nobodyCalls(run)) {
      const wasSpeaking = !state.silent
      state.silent = true
      if (wasSpeaking) state.spell = newSpell()
      // Still listening: a subscription that failed is tried again.
      return Effect.andThen(wasSpeaking ? rest(run) : Effect.void, subscribe(run))
    }
    state.silent = false
    return Effect.andThen(subscribe(run), speak)
  })

/**
 * Say this server is there for as long as the scope is open and, with a
 * listener, hear the others. Never fails: a subscription that cannot be made
 * leaves the server not alone, and is tried again.
 */
/** The presence runs of the servers this process holds now (one, outside the E2E harness). */
const liveRuns: Set<PresenceRun> = new Set()

/**
 * PostgreSQL: the writes waiting for their server's word now, across the
 * servers of this process (`db.write.waiting`); `undefined` when no server
 * speaks, as on SQLite.
 */
export const presenceWaitingWrites = (): number | undefined =>
  liveRuns.size === 0
    ? undefined
    : [...liveRuns].reduce((total, run) => total + run.state.waiting, 0)

export const makeServerPresence = (
  handles: ServerPresenceHandles
): Effect.Effect<ServerPresence, never, Scope.Scope> =>
  Effect.gen(function* () {
    const run = newRun(handles)
    yield* Effect.acquireRelease(
      Effect.sync(() => liveRuns.add(run)),
      () => Effect.sync(() => liveRuns.delete(run))
    )
    const scope = yield* Effect.scope
    // Said beside whoever asks for it, in the server's own scope: nobody waits on a slow word.
    const speak = say(run, (word) => Effect.asVoid(Effect.forkIn(word, scope)))
    const presence = presenceOf(run, speak)
    yield* Effect.addFinalizer(() =>
      // effect-promise: total -- each unlisten's rejection is caught.
      Effect.promise(() =>
        Promise.all(run.unlisteners.list.map((unlisten) => unlisten().catch(() => undefined)))
      )
    )
    // A write of this server's own (a schedule, a background sweep) is something asked of it.
    yield* Effect.acquireRelease(
      Effect.sync(() => watchWriteBumps(presence.asked)),
      (unwatch) => Effect.sync(unwatch)
    )
    // Heard before it speaks: a server already there answers within its own next word.
    yield* subscribe(run)
    yield* Effect.forkScoped(
      turn(run, speak).pipe(Effect.repeat(Schedule.spaced(Duration.millis(PRESENCE_EVERY_MS))))
    )
    // Registered last, so run first: a stopping server says and tells nothing more.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        run.state.stopped = true
        wakeWaiters(run)
        return rest(run)
      })
    )
    return presence
  }).pipe(Effect.withSpan('cache.server-presence'))

/**
 * `inner`, trusted only while this server is alone on its database: with
 * another server heard, nothing kept is served or stored.
 */
export const whileAlone = (
  presence: Pick<ServerPresence, 'alone' | 'asked' | 'admitWrite'>,
  inner: Pick<ForeignWritesShape, 'catchUp' | 'catchUpWithin'>
): ForeignWritesShape => ({
  catchUp: Effect.suspend(() => {
    presence.asked()
    return Effect.map(inner.catchUp, (verdict): ForeignWritesVerdict =>
      verdict === 'current' && presence.alone() ? 'current' : 'unknown'
    )
  }),
  // Another server heard is no old proof: it is answered at once, never waited for.
  catchUpWithin: (within) =>
    Effect.suspend(() => {
      presence.asked()
      if (!presence.alone()) return Effect.succeed<ForeignWritesVerdict>('unknown')
      return Effect.map(inner.catchUpWithin(within), (verdict): ForeignWritesVerdict =>
        verdict === 'current' && presence.alone() ? 'current' : 'unknown'
      )
    }),
  admitWrite: presence.admitWrite,
})
